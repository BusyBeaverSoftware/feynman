//! Depth-4/5 courses (spec: Platform & Stack » Generation pipeline, step 4): the plan, then lessons
//! written just in time with one pre-fetched ahead. [`Generations`] holds every generation in flight,
//! of any depth, so that `cancel_generation` can stop it.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use rusqlite::Connection;
use serde_json::Value;
use tauri::async_runtime::JoinHandle;
use tauri::{AppHandle, Emitter, Manager};

use super::lesson::{self, LessonOutcome};
use super::orchestrator::{
    run_generation, run_quick_answer, save_lesson, Progress, ProgressPhase, QuickText, Run, TEXT_EVENT,
};
use super::plan::{generate_plan, PlanOutcome};
use super::remediate::{add_remedial_lesson, run_remedial_lesson};
use super::validate_ipc::{IpcValidator, PendingValidations};
use super::{LessonProfile, LessonValidator, Phase};
use crate::ai::prompts::course_lesson_system;
use crate::ai::{Ai, AiClient, AiRequest, Effort, Role};
use crate::db::commands::with_conn;
use crate::db::{repo_courses, repo_generation_log, repo_lessons, Db, DbError};
use crate::media::http::MediaHttp;
use crate::media::imagegen::{ImageGen, ImageGenerator};
use crate::media::narrate::NarrationQueue;
use crate::media::resolve;
use crate::media::youtube;
use crate::secrets::{SecretStore, Secrets};
use crate::settings;

const EVENT: &str = "gen://progress";
const CANCELLED: &str = "Generation was cancelled";

type Emit = dyn Fn(Progress) + Send + Sync;
type EmitText = dyn Fn(QuickText) + Send + Sync;

/// What a background generation works with.
#[derive(Clone)]
pub struct Context {
    pub db: Db,
    pub client: Arc<dyn AiClient>,
    pub validator: Arc<dyn LessonValidator>,
    pub emit: Arc<Emit>,
    /// Reports the streaming text of a depth-1 answer.
    pub emit_text: Arc<EmitText>,
    pub http: MediaHttp,
    pub imagegen: Arc<dyn ImageGenerator>,
    pub secrets: Arc<dyn SecretStore>,
    pub emit_media: Arc<resolve::Emit<'static>>,
}

impl Context {
    /// The running app's database, Claude client, webview validator and progress events.
    pub(super) fn of(app: AppHandle, ai: &Ai, pending: &Arc<PendingValidations>) -> Self {
        let db = app.state::<Db>().inner().clone();
        let validator = Arc::new(IpcValidator::new(app.clone(), Arc::clone(pending)));
        let queue = app.state::<NarrationQueue>().inner().clone();
        let narrate_db = db.clone();
        let http = app.state::<MediaHttp>().inner().clone();
        let imagegen = Arc::clone(&app.state::<ImageGen>().inner().0);
        let secrets = Arc::clone(&app.state::<Secrets>().inner().0);
        let emit_media = resolve::emitter(app.clone());
        let text_app = app.clone();
        let emit_text = move |text: QuickText| {
            if let Err(error) = text_app.emit(TEXT_EVENT, text) {
                eprintln!("feynman: could not emit {TEXT_EVENT}: {error}");
            }
        };
        let emit = move |progress: Progress| {
            let done = (progress.phase == ProgressPhase::Done)
                .then(|| progress.lesson_id.clone())
                .flatten();
            if let Err(error) = app.emit(EVENT, progress) {
                eprintln!("feynman: could not emit {EVENT}: {error}");
            }
            // After `done`, so that the lesson shows before any narration starts.
            if let Some(lesson_id) = done {
                match with_conn(&narrate_db, settings::load) {
                    Ok(settings) if settings.tts_auto_narrate => queue.enqueue_lesson(&lesson_id),
                    Ok(_) => {}
                    Err(error) => eprintln!("feynman: could not read the narration setting: {error}"),
                }
            }
        };
        Self {
            db,
            client: Arc::clone(&ai.0),
            validator,
            emit: Arc::new(emit),
            emit_text: Arc::new(emit_text),
            http,
            imagegen,
            secrets,
            emit_media: Arc::new(emit_media),
        }
    }
}

/// Plans an already created depth-4 or depth-5 course and saves the plan with its `pending` lessons.
/// Returns the first lesson's id; `None` when the course failed, which is recorded and reported.
pub async fn run_plan(
    db: &Db,
    client: &dyn AiClient,
    emit: &Emit,
    course_id: &str,
    query: &str,
    depth: u8,
) -> Option<String> {
    let run = Run {
        db,
        emit,
        course_id,
        lesson_id: None,
    };
    let model = match with_conn(db, |conn| settings::model_for(conn, Role::Planner)) {
        Ok(model) => model,
        Err(error) => {
            run.abort(&error);
            return None;
        }
    };

    let on_phase = |phase| match phase {
        Phase::Writing => run.progress(ProgressPhase::Planning, 10, "Planning the course"),
        Phase::Validating => run.progress(ProgressPhase::Validating, 80, "Checking the plan"),
    };
    match generate_plan(client, &model, query, depth, &on_phase).await {
        Ok(PlanOutcome::Ready { plan, log }) => {
            run.log(&log);
            match with_conn(db, |conn| repo_courses::save_plan(conn, course_id, &plan)) {
                Ok(lessons) => {
                    run.progress(ProgressPhase::Done, 100, "The course is planned");
                    return lessons.into_iter().next();
                }
                Err(error) => run.abort(&error),
            }
        }
        Ok(PlanOutcome::Failed { reason, log }) => {
            run.log(&log);
            run.fail(&reason);
        }
        Err(error) => run.abort(&error.to_string()),
    }
    None
}

/// A planned lesson and its place in the plan: its module and its rank among the module's planned
/// lessons, which is what addresses `plan_json` (`lesson_index` also counts remedial lessons).
type Placed<'a> = (&'a repo_lessons::Lesson, (i64, i64));

/// The user message of one lesson of a course: the question, the plan, what the earlier lessons
/// taught and which lesson to write.
fn lesson_message(
    query: &str,
    plan: &Value,
    (lesson, (module_position, lesson_position)): Placed<'_>,
    earlier: &[Placed<'_>],
    final_lesson: bool,
) -> Result<String, DbError> {
    let missing = || DbError::Invalid("the course plan does not have this lesson".to_owned());
    let module_index = usize::try_from(module_position).map_err(|_| missing())?;
    let lesson_index = usize::try_from(lesson_position).map_err(|_| missing())?;
    let module = &plan["modules"][module_index];
    let planned = module["lessons"].get(lesson_index).ok_or_else(missing)?;

    let mut message = format!("{query}\n\n## Course plan\n\n{plan}\n");
    if !earlier.is_empty() {
        message.push_str("\n## Earlier lessons\n\n");
        for (done, (done_module, done_lesson)) in earlier {
            let summary = done.summary.as_deref().unwrap_or_default();
            let summary = summary.split_whitespace().collect::<Vec<_>>().join(" ");
            message.push_str(&format!(
                "- Module {}, lesson {}, \"{}\": {summary}\n",
                done_module + 1,
                done_lesson + 1,
                done.title
            ));
        }
    }
    message.push_str(&format!(
        "\n## Write this lesson\n\nModule {}: {}\nLesson {}: {}\n",
        module_position + 1,
        module["title"].as_str().unwrap_or_default(),
        lesson_position + 1,
        lesson.title
    ));
    for field in ["objectiveKeys", "plannedActivityTypes", "estimatedMinutes"] {
        message.push_str(&format!("{field}: {}\n", planned[field]));
    }
    if final_lesson {
        message.push_str(
            "\nThis is the course's final lesson. Include exactly one activity of type project, as its own \
             activity block (not inside an assessment). Build it on the plan's project.brief.\n",
        );
    }
    Ok(message)
}

/// Whether the lesson at this plan position is the last lesson of the last module of `plan`.
fn is_final_lesson(plan: &Value, (module_position, lesson_position): (i64, i64)) -> bool {
    let Some(modules) = plan["modules"].as_array().filter(|modules| !modules.is_empty()) else {
        return false;
    };
    let last = modules.len() - 1;
    let lessons = modules[last]["lessons"].as_array().map_or(0, Vec::len);
    usize::try_from(module_position) == Ok(last) && lessons > 0 && usize::try_from(lesson_position) == Ok(lessons - 1)
}

/// The writer's request for a lesson of a planned course, the course's depth and whether the
/// lesson is the plan's final one (only depth 5 places a project there).
fn lesson_request(conn: &Connection, course_id: &str, lesson_id: &str) -> Result<(AiRequest, u8, bool), DbError> {
    let course = repo_courses::get_course(conn, course_id)?;
    let depth = match course.depth {
        4 => 4,
        5 => 5,
        other => return Err(DbError::Invalid(format!("depth {other} has no course lessons"))),
    };
    let plan = course
        .plan_json
        .ok_or_else(|| DbError::Invalid("the course has no plan".to_owned()))?;
    let lesson = repo_lessons::get_lesson(conn, lesson_id)?;
    let position = repo_lessons::plan_position(conn, &lesson)?
        .ok_or_else(|| DbError::Invalid("a remedial lesson is not part of the course plan".to_owned()))?;
    let earlier = repo_lessons::earlier_summaries(conn, lesson_id)?;
    let mut placed = Vec::with_capacity(earlier.len());
    for done in &earlier {
        // `earlier_summaries` only returns planned lessons, which all have a position.
        placed.extend(repo_lessons::plan_position(conn, done)?.map(|at| (done, at)));
    }
    let final_lesson = depth == 5 && is_final_lesson(&plan, position);
    let request = AiRequest {
        role: Role::Writer,
        model: settings::model_for(conn, Role::Writer)?,
        effort: Effort::Medium,
        system: course_lesson_system(depth),
        user: lesson_message(&course.query, &plan, (&lesson, position), &placed, final_lesson)?,
        schema: None, // `lesson::generate_lesson` sets the depth's schema
        images: vec![],
    };
    Ok((request, depth, final_lesson))
}

/// Generates and saves one lesson, logging what happened. The error is the reason to report.
async fn write_course_lesson(
    run: &Run<'_>,
    client: &dyn AiClient,
    validator: &dyn LessonValidator,
    lesson_id: &str,
) -> Result<(), String> {
    let logged = |reason: String| {
        run.log_error(&reason);
        reason
    };
    // The lock is released when this returns, before anything is awaited.
    let (request, depth, final_lesson) =
        with_conn(run.db, |conn| lesson_request(conn, run.course_id, lesson_id)).map_err(logged)?;
    let on_phase = |phase| match phase {
        Phase::Writing => run.progress(ProgressPhase::Writing, 10, "Writing the lesson"),
        Phase::Validating => run.progress(ProgressPhase::Validating, 80, "Checking the lesson"),
    };
    let outcome = lesson::generate_lesson(
        client,
        validator,
        request,
        LessonProfile::Depth(depth),
        final_lesson,
        &on_phase,
    )
    .await
    .map_err(|error| logged(error.to_string()))?;
    match outcome {
        LessonOutcome::Ready { lesson, log, .. } => {
            run.log(&log); // the warnings are already in it
            with_conn(run.db, |conn| save_lesson(conn, run.course_id, lesson_id, &lesson)).map_err(logged)
        }
        LessonOutcome::Failed { reason, log } => {
            run.log(&log);
            Err(reason)
        }
    }
}

/// Generates one lesson of a planned course. `Ok(true)` when it ended `ready`; `Ok(false)` when it
/// ended `failed`, which leaves the course and its other lessons as they were.
///
/// # Errors
///
/// When a failed lesson cannot be marked `failed`, as after its course was deleted.
pub async fn run_course_lesson(
    db: &Db,
    client: &dyn AiClient,
    validator: &dyn LessonValidator,
    emit: &Emit,
    course_id: &str,
    lesson_id: &str,
) -> Result<bool, String> {
    let run = Run {
        db,
        emit,
        course_id,
        lesson_id: Some(lesson_id),
    };
    match write_course_lesson(&run, client, validator, lesson_id).await {
        Ok(()) => {
            run.progress(ProgressPhase::Done, 100, "The lesson is ready");
            Ok(true)
        }
        Err(reason) => {
            let marked = with_conn(db, |conn| repo_lessons::set_lesson_status(conn, lesson_id, "failed"));
            run.progress(ProgressPhase::Failed, 100, &reason);
            marked.map(|()| false)
        }
    }
}

/// One background generation.
enum Job {
    /// The only lesson of a depth-1 course.
    Quick { lesson_id: String, query: String },
    /// The only lesson of a depth-2/3 course.
    Whole {
        lesson_id: String,
        query: String,
        depth: u8,
    },
    /// The plan of a depth-4/5 course.
    Plan { query: String, depth: u8 },
    /// One lesson of a planned course.
    CourseLesson { lesson_id: String },
    /// One remedial lesson, of a course of any depth.
    Remedial { lesson_id: String },
}

/// What a finished job leads to.
enum Then {
    Nothing,
    /// The course is planned: open its first lesson.
    Open(String),
    /// This lesson is ready: pre-fetch the one after it, if the lesson was opened.
    Chain(String),
}

/// Looks for the images and then the videos of a lesson that has just been reported done. The task
/// is not in [`Generations`]: the lesson is finished, so cancelling its course cannot reach the
/// media work, and the next lesson's pre-fetch does not wait for it.
fn spawn_media(context: &Context, lesson_id: &str) {
    let Context {
        db,
        client,
        http,
        imagegen,
        secrets,
        emit_media,
        ..
    } = context.clone();
    let lesson_id = lesson_id.to_owned();
    tauri::async_runtime::spawn(async move {
        resolve::resolve_lesson_images(&db, &*client, &http, &*imagegen, &lesson_id, &*emit_media).await;
        youtube::resolve_lesson_videos(&db, &*client, &http, &*secrets, &lesson_id, &*emit_media).await;
    });
}

impl Job {
    fn lesson_id(&self) -> Option<&str> {
        match self {
            Job::Quick { lesson_id, .. }
            | Job::Whole { lesson_id, .. }
            | Job::CourseLesson { lesson_id }
            | Job::Remedial { lesson_id } => Some(lesson_id),
            Job::Plan { .. } => None,
        }
    }

    async fn run(self, context: &Context, course_id: &str) -> Then {
        let Context {
            db,
            client,
            validator,
            emit,
            emit_text,
            ..
        } = context;
        match self {
            Job::Quick { lesson_id, query } => {
                run_quick_answer(db, &**client, &**emit, &**emit_text, course_id, &lesson_id, &query).await;
                Then::Nothing
            }
            Job::Whole {
                lesson_id,
                query,
                depth,
            } => {
                run_generation(
                    db,
                    &**client,
                    &**validator,
                    &**emit,
                    course_id,
                    &lesson_id,
                    &query,
                    depth,
                )
                .await;
                spawn_media(context, &lesson_id);
                Then::Nothing
            }
            Job::Plan { query, depth } => run_plan(db, &**client, &**emit, course_id, &query, depth)
                .await
                .map_or(Then::Nothing, Then::Open),
            Job::CourseLesson { lesson_id } => {
                match run_course_lesson(db, &**client, &**validator, &**emit, course_id, &lesson_id).await {
                    Ok(true) => {
                        spawn_media(context, &lesson_id);
                        Then::Chain(lesson_id)
                    }
                    Ok(false) => Then::Nothing,
                    Err(error) => {
                        eprintln!("feynman: could not mark lesson {lesson_id} failed: {error}");
                        Then::Nothing
                    }
                }
            }
            Job::Remedial { lesson_id } => {
                match run_remedial_lesson(db, &**client, &**validator, &**emit, course_id, &lesson_id).await {
                    Ok(true) => spawn_media(context, &lesson_id),
                    Ok(false) => {}
                    Err(error) => eprintln!("feynman: could not mark lesson {lesson_id} failed: {error}"),
                }
                // The lesson after it was pre-fetched with the one before.
                Then::Nothing
            }
        }
    }
}

struct Entry {
    /// Tells this task from a later one under the same key.
    number: u64,
    course_id: String,
    /// `None` for a course plan.
    lesson_id: Option<String>,
    /// Whether to pre-fetch the next lesson once this one is ready. Read when the task ends.
    chain: bool,
    handle: JoinHandle<()>,
}

#[derive(Default)]
struct Tasks {
    /// By lesson id, or by course id for a plan.
    running: HashMap<String, Entry>,
    spawned: u64,
}

/// Records a cancelled task: a course lesson goes back to `pending`; a depth-2/3 lesson and its
/// course, and a course still being planned, become `failed`.
fn mark_cancelled(conn: &Connection, course_id: &str, lesson_id: Option<&str>) -> Result<(), DbError> {
    let course = repo_courses::get_course(conn, course_id)?;
    // A remedial lesson is an extra, whatever the depth: it can be asked for again.
    let remedial = match lesson_id {
        Some(lesson_id) => repo_lessons::get_lesson(conn, lesson_id)?.kind == "remedial",
        None => false,
    };
    match lesson_id {
        Some(lesson_id) if course.depth >= 4 || remedial => {
            repo_lessons::reset_if_generating(conn, lesson_id, "pending")?;
        }
        Some(lesson_id) => {
            if repo_lessons::reset_if_generating(conn, lesson_id, "failed")? {
                repo_courses::set_course_status(conn, course_id, "failed")?;
            }
        }
        None if course.status == "planning" => repo_courses::set_course_status(conn, course_id, "failed")?,
        None => {}
    }
    repo_generation_log::insert_log(conn, Some(course_id), lesson_id, "info", "cancelled", None)
}

/// The generations in flight. Tauri managed state; clones share it. Its lock is taken before the
/// database's, never after.
#[derive(Clone, Default)]
pub struct Generations(Arc<Mutex<Tasks>>);

impl Generations {
    fn lock(&self) -> MutexGuard<'_, Tasks> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn spawn(&self, tasks: &mut Tasks, context: &Context, course_id: String, job: Job, chain: bool) {
        tasks.spawned += 1;
        let number = tasks.spawned;
        let lesson_id = job.lesson_id().map(str::to_owned);
        let key = lesson_id.clone().unwrap_or_else(|| course_id.clone());
        let (registry, context) = (self.clone(), context.clone());
        let (task_key, task_course) = (key.clone(), course_id.clone());
        // The caller holds the lock, so the task cannot finish before its entry is in.
        let handle = tauri::async_runtime::spawn(async move {
            let then = job.run(&context, &task_course).await;
            registry.finish(&context, &task_key, number, then);
        });
        let entry = Entry {
            number,
            course_id,
            lesson_id,
            chain,
            handle,
        };
        tasks.running.insert(key, entry);
    }

    /// Removes a finished task and starts what follows it, in one step so that no cancel falls
    /// between the two. A cancelled task has no entry left and starts nothing.
    fn finish(&self, context: &Context, key: &str, number: u64, then: Then) {
        let mut tasks = self.lock();
        if tasks.running.get(key).is_none_or(|entry| entry.number != number) {
            return;
        }
        let chain = tasks.running.remove(key).is_some_and(|entry| entry.chain);
        let started = match then {
            Then::Open(lesson_id) => self.start_lesson(&mut tasks, context, &lesson_id, true),
            Then::Chain(lesson_id) if chain => self.prefetch_after(&mut tasks, context, &lesson_id),
            Then::Chain(_) | Then::Nothing => Ok(()),
        };
        if let Err(error) = started {
            eprintln!("feynman: could not start the next lesson: {error}");
        }
    }

    /// Generates a course lesson unless it is already in flight or has its content. `chain` marks a
    /// lesson that was opened: the one after it is pre-fetched once this one is ready, or at once if
    /// it already is.
    fn start_lesson(&self, tasks: &mut Tasks, context: &Context, lesson_id: &str, chain: bool) -> Result<(), String> {
        if let Some(entry) = tasks.running.get_mut(lesson_id) {
            entry.chain |= chain;
            return Ok(());
        }
        let (course_id, remedial, claimed) = with_conn(&context.db, |conn| {
            let lesson = repo_lessons::get_lesson(conn, lesson_id)?;
            Ok((
                lesson.course_id,
                lesson.kind == "remedial",
                repo_lessons::claim_lesson(conn, lesson_id)?,
            ))
        })?;
        let lesson_id = lesson_id.to_owned();
        if claimed && remedial {
            // Nothing is pre-fetched after a remedial lesson, opened or not.
            self.spawn(tasks, context, course_id, Job::Remedial { lesson_id }, false);
        } else if claimed {
            self.spawn(tasks, context, course_id, Job::CourseLesson { lesson_id }, chain);
        } else if chain && !remedial {
            self.prefetch_after(tasks, context, &lesson_id)?;
        }
        Ok(())
    }

    /// Starts the next planned lesson if it is `pending`. A pre-fetch never chains, and a `failed`
    /// lesson waits for the learner.
    fn prefetch_after(&self, tasks: &mut Tasks, context: &Context, lesson_id: &str) -> Result<(), String> {
        let next = with_conn(&context.db, |conn| repo_lessons::next_planned_lesson(conn, lesson_id))?;
        match next {
            Some(next) if next.status == "pending" => self.start_lesson(tasks, context, &next.id, false),
            _ => Ok(()),
        }
    }

    /// Generates a course that was just created: its lesson at depth 1 to 3, its plan at depth 4/5.
    pub(super) fn start_course(
        &self,
        context: &Context,
        course_id: &str,
        lesson_id: Option<String>,
        query: String,
        depth: u8,
    ) -> Result<(), String> {
        let mut tasks = self.lock();
        let job = match lesson_id {
            Some(lesson_id) => {
                // Before the task runs, so that cancelling it at once still finds it `generating`.
                with_conn(&context.db, |conn| repo_lessons::claim_lesson(conn, &lesson_id))?;
                if depth == 1 {
                    Job::Quick { lesson_id, query }
                } else {
                    Job::Whole {
                        lesson_id,
                        query,
                        depth,
                    }
                }
            }
            None => Job::Plan { query, depth },
        };
        self.spawn(&mut tasks, context, course_id.to_owned(), job, false);
        Ok(())
    }

    /// The learner opened a lesson of a depth-4/5 course, or a remedial lesson of any course:
    /// generates it if it needs it and, for a planned lesson, sees that the next one is pre-fetched.
    /// Returns at once.
    ///
    /// # Errors
    ///
    /// For an unknown lesson, or a planned one of a course of another depth.
    pub fn open_lesson(&self, context: &Context, lesson_id: &str) -> Result<(), String> {
        let (depth, remedial) = with_conn(&context.db, |conn| {
            let lesson = repo_lessons::get_lesson(conn, lesson_id)?;
            Ok((
                repo_courses::get_course(conn, &lesson.course_id)?.depth,
                lesson.kind == "remedial",
            ))
        })?;
        if !remedial && !matches!(depth, 4 | 5) {
            return Err("only depth 4–5 lessons are generated on demand".to_owned());
        }
        self.start_lesson(&mut self.lock(), context, lesson_id, true)
    }

    /// The learner asked for a remedial lesson after `after_lesson_id`: inserts it and starts writing
    /// it, or, when one for these objectives is already `pending`, `generating` or `ready`, uses that
    /// one. Returns the lesson's id at once.
    ///
    /// # Errors
    ///
    /// For no objectives, or a lesson that is unknown or of another course.
    pub fn start_remedial(
        &self,
        context: &Context,
        course_id: &str,
        after_lesson_id: &str,
        objective_keys: &[String],
    ) -> Result<String, String> {
        let mut tasks = self.lock();
        let (lesson, _) = with_conn(&context.db, |conn| {
            add_remedial_lesson(conn, course_id, after_lesson_id, objective_keys)
        })?;
        self.start_lesson(&mut tasks, context, &lesson.id, false)?;
        Ok(lesson.id)
    }

    /// Stops every generation of a course and records it. Finished lessons are left as they are.
    /// Returns the aborted tasks.
    pub fn cancel(&self, context: &Context, course_id: &str) -> Vec<JoinHandle<()>> {
        let mut cancelled = Vec::new();
        {
            let mut tasks = self.lock();
            let keys: Vec<String> = tasks
                .running
                .iter()
                .filter(|(_, entry)| entry.course_id == course_id)
                .map(|(key, _)| key.clone())
                .collect();
            for entry in keys.iter().filter_map(|key| tasks.running.remove(key)) {
                entry.handle.abort();
                let marked = with_conn(&context.db, |conn| {
                    mark_cancelled(conn, course_id, entry.lesson_id.as_deref())
                });
                if let Err(error) = marked {
                    eprintln!("feynman: could not record the cancelled generation of course {course_id}: {error}");
                }
                cancelled.push(entry);
            }
        }
        cancelled
            .into_iter()
            .map(|entry| {
                (context.emit)(Progress {
                    course_id: entry.course_id,
                    lesson_id: entry.lesson_id,
                    phase: ProgressPhase::Failed,
                    pct: 100,
                    message: CANCELLED.to_owned(),
                });
                entry.handle
            })
            .collect()
    }
}

/// Generates a depth-4/5 lesson the learner opened, in the background. Returns at once.
#[tauri::command(async)]
pub fn generate_lesson(
    app: AppHandle,
    ai: tauri::State<'_, Ai>,
    pending: tauri::State<'_, Arc<PendingValidations>>,
    generations: tauri::State<'_, Generations>,
    lesson_id: String,
) -> Result<(), String> {
    generations.open_lesson(&Context::of(app, &ai, &pending), &lesson_id)
}

/// Inserts a remedial lesson after a lesson, for the objectives the learner is weak at, and writes
/// it in the background. Returns its id at once.
#[tauri::command(async)]
pub fn generate_remedial_lesson(
    app: AppHandle,
    ai: tauri::State<'_, Ai>,
    pending: tauri::State<'_, Arc<PendingValidations>>,
    generations: tauri::State<'_, Generations>,
    course_id: String,
    lesson_id: String,
    objective_keys: Vec<String>,
) -> Result<String, String> {
    generations.start_remedial(
        &Context::of(app, &ai, &pending),
        &course_id,
        &lesson_id,
        &objective_keys,
    )
}

/// Stops every generation of a course that is in flight.
#[tauri::command(async)]
pub fn cancel_generation(
    app: AppHandle,
    ai: tauri::State<'_, Ai>,
    pending: tauri::State<'_, Arc<PendingValidations>>,
    generations: tauri::State<'_, Generations>,
    course_id: String,
) {
    generations.cancel(&Context::of(app, &ai, &pending), &course_id);
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use serde_json::json;
    use tokio::sync::Notify;

    use super::*;
    use crate::ai::prompts::plan_system;
    use crate::ai::recorded::{sse_text_response, RecordedClient};
    use crate::ai::{AiError, BoxFuture, MessageResult};
    use crate::db::test_support::memory_db;
    use crate::db::{repo_activities, repo_media};
    use crate::gen::orchestrator::create_generation;
    use crate::gen::{GenError, LessonCheck, LessonProfile};
    use crate::media::imagegen::FakeGenerator;
    use crate::media::resolve::tests as media;
    use crate::secrets::MemoryStore;
    use wiremock::matchers::any;
    use wiremock::{Mock, MockServer, Request, ResponseTemplate};

    const PLAN_D4: &str = include_str!("../../../src/lesson/fixtures/course-plan.d4.json");
    const PLAN_D5: &str = include_str!("../../../src/lesson/fixtures/course-plan.d5.json");
    const D2: &str = include_str!("../../../src/lesson/fixtures/lesson.d2.json");
    const D3: &str = include_str!("../../../src/lesson/fixtures/lesson.d3.json");
    const D4: &str = include_str!("../../../src/lesson/fixtures/lesson.d4.json");
    const D5: &str = include_str!("../../../src/lesson/fixtures/lesson.d5.json");
    const REFUSAL: &str = include_str!("../../tests/fixtures/sse/refusal.sse");
    const QUERY: &str = "How does photosynthesis work?";

    /// Accepts every lesson that reaches it.
    struct Accepting;

    impl LessonValidator for Accepting {
        fn validate<'a>(&'a self, _: &'a Value, _: LessonProfile) -> BoxFuture<'a, Result<LessonCheck, GenError>> {
            Box::pin(async { Ok(LessonCheck::default()) })
        }
    }

    /// Records each request, then waits to be released before answering it.
    #[derive(Default)]
    struct HangingClient {
        requests: Mutex<Vec<AiRequest>>,
        release: Notify,
        answers: RecordedClient,
    }

    impl HangingClient {
        fn sent(&self) -> usize {
            self.requests.lock().expect("lock").len()
        }
    }

    impl AiClient for HangingClient {
        fn send<'a>(
            &'a self,
            req: AiRequest,
            on_text: &'a (dyn Fn(&str) + Send + Sync),
        ) -> BoxFuture<'a, Result<MessageResult, AiError>> {
            Box::pin(async move {
                self.requests.lock().expect("lock").push(req.clone());
                self.release.notified().await;
                self.answers.send(req, on_text).await
            })
        }
    }

    struct Fixture {
        context: Context,
        generations: Generations,
        events: Arc<Mutex<Vec<Progress>>>,
    }

    impl Fixture {
        fn new(client: Arc<dyn AiClient>) -> Self {
            let events = Arc::new(Mutex::new(Vec::new()));
            let seen = Arc::clone(&events);
            let context = Context {
                db: memory_db(),
                client,
                validator: Arc::new(Accepting),
                emit: Arc::new(move |progress| seen.lock().expect("lock").push(progress)),
                emit_text: Arc::new(|_| {}),
                http: MediaHttp::new(),
                imagegen: Arc::new(FakeGenerator::unconfigured()),
                secrets: Arc::new(MemoryStore::default()),
                emit_media: Arc::new(|_| {}),
            };
            Self {
                context,
                generations: Generations::default(),
                events,
            }
        }

        fn conn(&self) -> MutexGuard<'_, Connection> {
            self.context.db.conn().expect("lock")
        }

        /// A new course of this depth with its plan saved. Returns its id and its lessons'.
        fn planned(&self, depth: u8) -> (String, Vec<String>) {
            let plan = fixture(if depth == 4 { PLAN_D4 } else { PLAN_D5 });
            let conn = self.conn();
            let (course_id, _) = create_generation(&conn, QUERY, depth).expect("created");
            let lessons = repo_courses::save_plan(&conn, &course_id, &plan).expect("saved");
            (course_id, lessons)
        }

        fn course(&self, id: &str) -> repo_courses::Course {
            repo_courses::get_course(&self.conn(), id).expect("course")
        }

        fn lesson(&self, id: &str) -> repo_lessons::Lesson {
            repo_lessons::get_lesson(&self.conn(), id).expect("lesson")
        }

        fn statuses(&self, course_id: &str) -> Vec<String> {
            let lessons = repo_lessons::list_lessons(&self.conn(), course_id).expect("listed");
            lessons.into_iter().map(|lesson| lesson.status).collect()
        }

        fn open(&self, lesson_id: &str) {
            self.generations.open_lesson(&self.context, lesson_id).expect("opened");
        }

        fn running(&self) -> usize {
            self.generations.lock().running.len()
        }

        /// Waits until nothing is in flight. A task that panicked keeps its entry and times out here.
        async fn idle(&self) {
            until(|| self.running() == 0).await;
        }

        fn cancelled_logs(&self, course_id: &str) -> Vec<Option<String>> {
            let logs = repo_generation_log::list_logs(&self.conn(), course_id).expect("logs");
            logs.into_iter()
                .filter(|log| log.message == "cancelled")
                .map(|log| log.lesson_id)
                .collect()
        }

        fn last_event(&self) -> Progress {
            self.events.lock().expect("lock").last().expect("an event").clone()
        }
    }

    async fn until(done: impl Fn() -> bool) {
        let waiting = async {
            while !done() {
                tokio::time::sleep(Duration::from_millis(1)).await;
            }
        };
        tokio::time::timeout(Duration::from_secs(10), waiting)
            .await
            .expect("timed out");
    }

    fn fixture(text: &str) -> Value {
        serde_json::from_str(text).expect("fixture is JSON")
    }

    fn answer(value: &Value) -> String {
        sse_text_response(&value.to_string(), "end_turn")
    }

    /// The depth-5 lesson fixture with its own summary.
    fn summarised(summary: &str) -> String {
        let mut lesson = fixture(D5);
        lesson["summary"] = json!(summary);
        answer(&lesson)
    }

    fn recorded<S: Into<String>>(answers: impl IntoIterator<Item = S>) -> (Arc<RecordedClient>, Fixture) {
        let client = Arc::new(RecordedClient::new(answers));
        let fixture = Fixture::new(client.clone());
        (client, fixture)
    }

    /// Answers nothing until released, then with `answers` in turn.
    fn hanging<S: Into<String>>(answers: impl IntoIterator<Item = S>) -> (Arc<HangingClient>, Fixture) {
        let client = Arc::new(HangingClient {
            answers: RecordedClient::new(answers),
            ..HangingClient::default()
        });
        let fixture = Fixture::new(client.clone());
        (client, fixture)
    }

    #[tokio::test]
    async fn a_task_on_the_apps_runtime_can_be_aborted_from_a_test() {
        let handle = tauri::async_runtime::spawn(std::future::pending::<()>());

        handle.abort();

        assert!(handle.await.is_err());
    }

    #[tokio::test]
    async fn a_planned_course_writes_its_first_lesson_and_pre_fetches_the_second() {
        for (depth, plan, lesson, plan_schema, lesson_schema) in [
            (
                4,
                PLAN_D4,
                D4,
                include_str!("../../../schemas/course-plan.d4.json"),
                include_str!("../../../schemas/lesson.request.json"),
            ),
            (
                5,
                PLAN_D5,
                D5,
                include_str!("../../../schemas/course-plan.d5.json"),
                include_str!("../../../schemas/lesson.request.json"),
            ),
        ] {
            let (plan, lesson) = (fixture(plan), fixture(lesson));
            let (client, test) = recorded([answer(&plan), answer(&lesson), answer(&lesson)]);
            settings::update(&test.conn(), "models.planner", &json!("my-planner")).expect("stored");
            settings::update(&test.conn(), "models.writer", &json!("my-writer")).expect("stored");
            let (course_id, lesson_id) = create_generation(&test.conn(), QUERY, depth).expect("created");

            test.generations
                .start_course(&test.context, &course_id, lesson_id, QUERY.to_owned(), depth)
                .expect("started");
            test.idle().await;

            let course = test.course(&course_id);
            assert_eq!(course.status, "ready");
            assert_eq!(course.title.as_deref(), plan["title"].as_str());
            assert_eq!(course.plan_json, Some(plan.clone()));
            let statuses = test.statuses(&course_id);
            assert_eq!(statuses[..3], ["ready", "ready", "pending"]);
            assert!(statuses[3..].iter().all(|status| status == "pending"));

            let requests = client.requests();
            let sent: Vec<(Role, &str, Option<&Value>)> = requests
                .iter()
                .map(|r| (r.role, r.model.as_str(), r.schema.as_ref()))
                .collect();
            let (plan_schema, lesson_schema) = (fixture(plan_schema), fixture(lesson_schema));
            let writer = (Role::Writer, "my-writer", Some(&lesson_schema));
            assert_eq!(
                sent,
                [(Role::Planner, "my-planner", Some(&plan_schema)), writer, writer]
            );
            assert_eq!(requests[0].system, plan_system(depth));
            for request in &requests[1..] {
                assert_eq!(request.system, course_lesson_system(depth));
                assert_eq!(request.effort, Effort::Medium);
            }

            let events = test.events.lock().expect("lock");
            let plan_events: Vec<(ProgressPhase, u8)> = events
                .iter()
                .filter(|event| event.lesson_id.is_none())
                .map(|event| (event.phase, event.pct))
                .collect();
            assert_eq!(
                plan_events,
                [
                    (ProgressPhase::Planning, 10),
                    (ProgressPhase::Validating, 80),
                    (ProgressPhase::Done, 100)
                ]
            );
            assert_eq!(
                serde_json::to_value(&events[0]).expect("serializable"),
                json!({ "courseId": course_id, "phase": "planning", "pct": 10, "message": "Planning the course" })
            );
        }
    }

    /// A lesson of this fixture with one image request as its second block.
    fn with_image(text: &str) -> Value {
        let mut lesson = fixture(text);
        let blocks = lesson["blocks"].as_array_mut().expect("blocks");
        blocks.retain(|block| block["kind"] != "image");
        let request = json!({ "query": "a prism", "alt": "A prism", "purpose": "factual", "allowGenerated": false });
        blocks.insert(1, json!({ "kind": "image", "request": request }));
        lesson
    }

    /// Serves one Commons image and logs each request's path, with `done` and the media status
    /// the lesson's events add, in the order they happen.
    async fn watched(test: &mut Fixture) -> (MockServer, Arc<Mutex<Vec<String>>>) {
        let server = MockServer::start().await;
        let seen = Arc::new(Mutex::new(Vec::new()));
        let log = Arc::clone(&seen);
        let found = media::commons(&server, 1);
        Mock::given(any())
            .respond_with(move |request: &Request| {
                let at = request.url.path().to_owned();
                log.lock().expect("lock").push(at.clone());
                match at.as_str() {
                    "/w/api.php" => found.clone(),
                    "/thumb/0" => media::image(media::PNG, "image/png"),
                    _ => ResponseTemplate::new(500),
                }
            })
            .mount(&server)
            .await;
        let (done, updated) = (Arc::clone(&seen), Arc::clone(&seen));
        test.context.http = media::http(&server);
        test.context.emit = Arc::new(move |progress| {
            if progress.phase == ProgressPhase::Done {
                done.lock().expect("lock").push("done".to_owned());
            }
        });
        test.context.emit_media = Arc::new(move |update| updated.lock().expect("lock").push(update.media.status));
        (server, seen)
    }

    const IMAGE_ORDER: [&str; 5] = ["done", "/w/api.php", "/v1/images/", "/thumb/0", "ready"];

    #[tokio::test]
    async fn a_course_lesson_is_done_before_its_images_are_looked_for_in_the_background() {
        let lesson = with_image(D4);
        let (_, mut test) = recorded([answer(&lesson), media::answer(&json!(0))]);
        let (_server, seen) = watched(&mut test).await;
        let (course_id, lessons) = test.planned(4);

        let then = Job::CourseLesson {
            lesson_id: lessons[0].clone(),
        }
        .run(&test.context, &course_id)
        .await;

        assert!(matches!(then, Then::Chain(_)));
        let media: Vec<_> = repo_media::list_for_lesson(&test.conn(), &lessons[0])
            .expect("listed")
            .into_iter()
            .filter(|row| row.kind == "image")
            .collect();
        assert_eq!(media.len(), 1);
        // The D4 fixture also has a video block. With no YouTube key it fails after the image is done.
        let order = [IMAGE_ORDER.as_slice(), &["failed"]].concat();
        until(|| seen.lock().expect("lock").len() == order.len()).await;
        assert_eq!(*seen.lock().expect("lock"), order);
        let media: Vec<_> = repo_media::list_for_lesson(&test.conn(), &lessons[0])
            .expect("listed")
            .into_iter()
            .filter(|row| row.kind == "image")
            .collect();
        assert_eq!(media[0].status, "ready");
    }

    #[tokio::test]
    async fn a_whole_lesson_is_done_before_its_images_and_cancelling_does_not_reach_them() {
        let lesson = with_image(D2);
        let (_, mut test) = recorded([answer(&lesson), media::answer(&json!(0))]);
        let (_server, seen) = watched(&mut test).await;
        let (course_id, lesson_id) = create_generation(&test.conn(), QUERY, 2).expect("created");
        let lesson_id = lesson_id.expect("a lesson");

        let then = Job::Whole {
            lesson_id: lesson_id.clone(),
            query: QUERY.to_owned(),
            depth: 2,
        }
        .run(&test.context, &course_id)
        .await;

        assert!(matches!(then, Then::Nothing));
        assert_eq!(test.running(), 0); // nothing a cancel could abort
        until(|| seen.lock().expect("lock").len() == IMAGE_ORDER.len()).await;
        assert_eq!(*seen.lock().expect("lock"), IMAGE_ORDER);
    }

    #[tokio::test]
    async fn a_plan_that_fails_fails_the_course_and_starts_no_lesson() {
        let (client, test) = recorded([REFUSAL]);
        let (course_id, _) = create_generation(&test.conn(), QUERY, 5).expect("created");

        test.generations
            .start_course(&test.context, &course_id, None, QUERY.to_owned(), 5)
            .expect("started");
        test.idle().await;

        assert_eq!(test.course(&course_id).status, "failed");
        assert!(test.statuses(&course_id).is_empty());
        let last = test.last_event();
        assert_eq!((last.phase, last.lesson_id), (ProgressPhase::Failed, None));
        assert_eq!(client.requests().len(), 1);
    }

    #[tokio::test]
    async fn an_opened_lesson_is_followed_by_one_pre_fetch_and_nothing_more() {
        let (client, test) = recorded([summarised("one"), summarised("two")]);
        let (course_id, lessons) = test.planned(5);

        test.open(&lessons[0]);
        test.idle().await;

        assert_eq!(test.statuses(&course_id)[..3], ["ready", "ready", "pending"]);
        assert_eq!(test.lesson(&lessons[1]).summary.as_deref(), Some("two"));
        assert_eq!(client.requests().len(), 2);
    }

    #[tokio::test]
    async fn a_request_holds_the_plan_and_the_earlier_summaries_in_order() {
        let (client, test) = recorded([
            summarised("Leaves have\ncells."),
            summarised("Cells hold chloroplasts."),
        ]);
        let (_, lessons) = test.planned(5);
        test.open(&lessons[0]);
        test.idle().await;
        let third = [summarised("Light is caught."), summarised("Water is split.")];
        let client_for_third = Arc::new(RecordedClient::new(third));
        let context = Context {
            client: client_for_third.clone(),
            ..test.context.clone()
        };

        test.generations.open_lesson(&context, &lessons[2]).expect("opened");
        test.idle().await;

        let first = &client.requests()[0].user;
        assert!(!first.contains("## Earlier lessons"), "{first}");
        let user = &client_for_third.requests()[0].user;
        let plan = fixture(PLAN_D5);
        assert!(user.starts_with(&format!("{QUERY}\n\n## Course plan\n\n{plan}\n")));
        let expected = "\n## Earlier lessons\n\n\
             - Module 1, lesson 1, \"Inside a leaf\": Leaves have cells.\n\
             - Module 1, lesson 2, \"The chloroplast\": Cells hold chloroplasts.\n\
             \n## Write this lesson\n\n\
             Module 1: Where it happens\n\
             Lesson 3: Catching light\n\
             objectiveKeys: [\"light-capture\"]\n\
             plannedActivityTypes: [\"mcq\",\"short_answer\"]\n\
             estimatedMinutes: 12\n";
        assert!(user.ends_with(expected), "{user}");
    }

    #[tokio::test]
    async fn only_the_final_lesson_of_a_depth_five_course_is_asked_for_a_project() {
        let mut with_project = fixture(D5);
        let project = json!({
            "kind": "activity",
            "activity": {
                "type": "project", "key": "capstone", "prompt": "Build it.", "objectiveKeys": ["light-capture"],
                "difficulty": 4, "bloom": "create", "points": 10, "hints": [], "explanation": "It uses the course.",
                "estimatedSeconds": 3600, "brief": "Explain photosynthesis.",
                "deliverables": [{ "key": "essay", "description": "A short essay.", "kind": "text" }],
                "rubric": [
                    { "key": "a", "criterion": "Correct", "points": 4 },
                    { "key": "b", "criterion": "Clear", "points": 3 },
                    { "key": "c", "criterion": "Complete", "points": 3 }
                ],
                "milestones": ["Outline", "Draft"]
            }
        });
        with_project["blocks"]
            .as_array_mut()
            .expect("blocks")
            .insert(1, project);
        let (client, test) = recorded([
            summarised("Not last."),
            summarised("Prefetched."),
            answer(&with_project),
        ]);
        let (course_id, lessons) = test.planned(5);

        test.open(&lessons[0]);
        test.idle().await;
        test.open(&lessons[lessons.len() - 1]);
        test.idle().await;

        let instruction = "Include exactly one activity of type project";
        let requests = client.requests();
        assert!(!requests[0].user.contains(instruction), "{}", requests[0].user);
        let last = requests.last().expect("a request");
        assert!(last.user.contains(instruction), "{}", last.user);
        assert!(last.user.contains("Lesson 3: "), "{}", last.user);
        let saved = test.lesson(&lessons[lessons.len() - 1]);
        assert_eq!(saved.status, "ready", "{:?}", test.statuses(&course_id));
        let content = saved.content_json.expect("content");
        let projects = content["blocks"]
            .as_array()
            .expect("blocks")
            .iter()
            .filter(|block| block["kind"] == "activity" && block["activity"]["type"] == "project")
            .count();
        assert_eq!(projects, 1);
    }

    #[tokio::test]
    async fn opening_a_ready_lesson_pre_fetches_only_a_pending_next_one() {
        for (next, requests) in [("pending", 1), ("failed", 0), ("ready", 0)] {
            let (client, test) = recorded([summarised("two")]);
            let (_, lessons) = test.planned(5);
            repo_lessons::set_lesson_status(&test.conn(), &lessons[0], "completed").expect("status");
            repo_lessons::set_lesson_status(&test.conn(), &lessons[1], next).expect("status");

            test.open(&lessons[0]);
            test.idle().await;

            assert_eq!(client.requests().len(), requests, "{next}");
            assert_eq!(test.lesson(&lessons[0]).status, "completed");
            assert_eq!(test.lesson(&lessons[2]).status, "pending");
        }
    }

    #[tokio::test]
    async fn opening_a_lesson_twice_makes_one_request() {
        let (client, test) = hanging(Vec::<String>::new());
        let (course_id, lessons) = test.planned(5);

        test.open(&lessons[0]);
        test.open(&lessons[0]);
        until(|| client.sent() > 0).await;

        assert_eq!((client.sent(), test.running()), (1, 1));
        assert_eq!(test.lesson(&lessons[0]).status, "generating");
        test.generations.cancel(&test.context, &course_id);
    }

    #[tokio::test]
    async fn opening_a_lesson_that_is_being_pre_fetched_pre_fetches_the_one_after_it() {
        let (client, test) = hanging([summarised("two"), summarised("three")]);
        let (course_id, lessons) = test.planned(5);
        repo_lessons::set_lesson_status(&test.conn(), &lessons[0], "ready").expect("status");
        test.open(&lessons[0]); // pre-fetches lesson 1
        until(|| client.sent() == 1).await;

        test.open(&lessons[1]);
        client.release.notify_one();
        until(|| client.sent() == 2).await;

        assert_eq!(test.statuses(&course_id)[1..3], ["ready", "generating"]);
        client.release.notify_one();
        test.idle().await;
        assert_eq!(test.statuses(&course_id)[1..4], ["ready", "ready", "pending"]);
    }

    #[tokio::test]
    async fn a_lesson_left_generating_by_an_earlier_run_is_claimed_again() {
        let (client, test) = recorded([summarised("one"), summarised("two")]);
        let (_, lessons) = test.planned(5);
        repo_lessons::set_lesson_status(&test.conn(), &lessons[0], "generating").expect("status");

        test.open(&lessons[0]);
        test.idle().await;

        assert_eq!(test.lesson(&lessons[0]).status, "ready");
        assert_eq!(client.requests().len(), 2);
    }

    #[tokio::test]
    async fn a_failed_course_lesson_fails_only_itself() {
        let (client, test) = recorded([REFUSAL]);
        let (course_id, lessons) = test.planned(4);
        let title = test.course(&course_id).title;

        test.open(&lessons[0]);
        test.idle().await;

        let course = test.course(&course_id);
        assert_eq!((course.status.as_str(), course.title), ("ready", title));
        assert_eq!(test.statuses(&course_id), ["failed", "pending", "pending"]);
        let last = test.last_event();
        assert_eq!(last.phase, ProgressPhase::Failed);
        assert_eq!(last.lesson_id.as_ref(), Some(&lessons[0]));
        assert_eq!(last.message, "the model refused the request: cyber");
        let logs = repo_generation_log::list_logs(&test.conn(), &course_id).expect("logs");
        let errors: Vec<&str> = logs.iter().map(|log| log.message.as_str()).collect();
        assert_eq!(errors, [last.message.as_str()]);
        assert_eq!(client.requests().len(), 1);
    }

    #[tokio::test]
    async fn only_lessons_of_depth_four_and_five_are_generated_on_demand() {
        let (client, test) = recorded(Vec::<String>::new());
        let (_, lesson_id) = create_generation(&test.conn(), QUERY, 3).expect("created");
        let lesson_id = lesson_id.expect("a lesson");

        let result = test.generations.open_lesson(&test.context, &lesson_id);

        assert_eq!(result, Err("only depth 4–5 lessons are generated on demand".to_owned()));
        assert!(test.generations.open_lesson(&test.context, "nope").is_err());
        assert_eq!(test.lesson(&lesson_id).status, "pending");
        assert!(client.requests().is_empty());
    }

    #[tokio::test]
    async fn cancelling_a_lesson_leaves_it_pending_and_the_finished_one_intact() {
        let (client, test) = hanging([summarised("one")]);
        let (course_id, lessons) = test.planned(5);
        client.release.notify_one();
        test.open(&lessons[0]);
        until(|| client.sent() == 2).await; // lesson 1 is in flight
        let snapshot = |id: &str| {
            let activities = repo_activities::list_activities(&test.conn(), id).expect("listed");
            (test.lesson(id), activities)
        };
        let before = snapshot(&lessons[0]);
        assert!(before.0.status == "ready" && !before.1.is_empty());

        let mut handles = test.generations.cancel(&test.context, &course_id);

        assert_eq!(handles.len(), 1);
        assert!(handles.remove(0).await.is_err(), "the task was not aborted");
        assert_eq!(test.running(), 0);
        assert_eq!(test.lesson(&lessons[1]).status, "pending");
        assert_eq!(snapshot(&lessons[0]), before);
        assert_eq!(test.course(&course_id).status, "ready");
        assert_eq!(test.cancelled_logs(&course_id), [Some(lessons[1].clone())]);
        let last = test.last_event();
        assert_eq!(
            (last.phase, last.lesson_id.as_ref(), last.message.as_str()),
            (ProgressPhase::Failed, Some(&lessons[1]), CANCELLED)
        );
        assert_eq!(client.sent(), 2);
    }

    fn keys(keys: &[&str]) -> Vec<String> {
        keys.iter().map(|key| (*key).to_owned()).collect()
    }

    #[test]
    fn a_remedial_row_before_a_planned_lesson_does_not_move_its_plan_entry() {
        let (_, test) = recorded(Vec::<String>::new());
        let (course_id, lessons) = test.planned(5);
        let module = |id: &str| test.lesson(id).module_index;
        let last = lessons.len() - 1;
        assert_eq!(module(&lessons[last - 1]), module(&lessons[last]), "same module");
        repo_lessons::insert_remedial_after(&test.conn(), &lessons[0], "r1").expect("inserted");
        repo_lessons::insert_remedial_after(&test.conn(), &lessons[last - 1], "r2").expect("inserted");

        let third = lesson_request(&test.conn(), &course_id, &lessons[2]).expect("request");
        let final_one = lesson_request(&test.conn(), &course_id, &lessons[last]).expect("request");

        assert!(third.0.user.ends_with(
            "Lesson 3: Catching light\nobjectiveKeys: [\"light-capture\"]\nplannedActivityTypes: [\"mcq\",\"short_answer\"]\nestimatedMinutes: 12\n"
        ), "{}", third.0.user);
        assert!(third
            .0
            .user
            .contains("Module 1: Where it happens\nLesson 3: Catching light"));
        assert!(!third.2, "not the final lesson");
        assert!(final_one.2, "the project rule still names the plan's last lesson");
        assert!(final_one
            .0
            .user
            .contains("Include exactly one activity of type project"));
        let second = repo_lessons::list_lessons(&test.conn(), &course_id).expect("listed")[1]
            .id
            .clone();
        let remedial = test.lesson(&second);
        assert_eq!(remedial.kind, "remedial");
        assert!(
            lesson_request(&test.conn(), &course_id, &remedial.id).is_err(),
            "no plan entry"
        );
    }

    #[test]
    fn earlier_lessons_are_labelled_with_their_plan_positions_around_a_remedial_row() {
        let (_, test) = recorded(Vec::<String>::new());
        let (course_id, lessons) = test.planned(5);
        for (id, summary) in [(&lessons[0], "first"), (&lessons[1], "second")] {
            repo_lessons::set_lesson_content(&test.conn(), id, &json!({}), summary).expect("content");
        }
        let remedial = repo_lessons::insert_remedial_after(&test.conn(), &lessons[0], "r").expect("inserted");
        repo_lessons::set_lesson_content(&test.conn(), &remedial.id, &json!({}), "remedial").expect("content");

        let (request, ..) = lesson_request(&test.conn(), &course_id, &lessons[2]).expect("request");

        assert!(
            request.user.contains(
                "- Module 1, lesson 1, \"Inside a leaf\": first\n- Module 1, lesson 2, \"The chloroplast\": second\n"
            ),
            "{}",
            request.user
        );
        assert!(!request.user.contains("remedial"));
    }

    #[tokio::test]
    async fn a_remedial_lesson_is_written_by_the_planner_with_its_own_prompt_and_nothing_follows() {
        let (client, test) = recorded([answer(&fixture(D3))]);
        settings::update(&test.conn(), "models.planner", &json!("my-planner")).expect("stored");
        let (course_id, lessons) = test.planned(5);

        let id = test
            .generations
            .start_remedial(&test.context, &course_id, &lessons[0], &keys(&["light-capture"]))
            .expect("started");
        test.idle().await;

        let saved = test.lesson(&id);
        assert_eq!((saved.kind.as_str(), saved.status.as_str()), ("remedial", "ready"));
        assert_eq!(saved.content_json, Some(fixture(D3)));
        assert_eq!(test.lesson(&lessons[1]).module_index, saved.module_index);
        assert_eq!(saved.lesson_index, 1);
        let requests = client.requests();
        assert_eq!(requests.len(), 1, "no pre-fetch");
        assert_eq!(
            (requests[0].role, requests[0].model.as_str()),
            (Role::Planner, "my-planner")
        );
        assert_eq!(
            requests[0].schema,
            Some(fixture(include_str!("../../../schemas/lesson.request.json")))
        );
        assert_eq!(requests[0].system, crate::ai::prompts::remedial_system());
        assert!(
            requests[0]
                .user
                .contains("## Objectives to repair\n\n- light-capture: "),
            "{}",
            requests[0].user
        );
        assert_eq!(
            test.statuses(&course_id)
                .iter()
                .filter(|status| *status == "pending")
                .count(),
            test.statuses(&course_id).len() - 1
        );
        // Opening it again changes nothing, and still pre-fetches nothing.
        test.open(&id);
        test.idle().await;
        assert_eq!(client.requests().len(), 1);
        assert_eq!(test.course(&course_id).status, "ready");
    }

    #[tokio::test]
    async fn a_second_request_for_the_same_objectives_returns_the_existing_lesson() {
        let (client, test) = recorded([answer(&fixture(D3)), answer(&fixture(D3))]);
        let (course_id, lessons) = test.planned(4);
        let ask = |after: &str, wanted: &[&str]| {
            test.generations
                .start_remedial(&test.context, &course_id, after, &keys(wanted))
        };

        let first = ask(&lessons[0], &["b", "a"]).expect("started");
        let again = ask(&lessons[0], &["a", "b", "a"]).expect("started");
        test.idle().await;
        let after_ready = ask(&lessons[1], &["a", "b"]).expect("started");

        assert_eq!(again, first);
        // After another lesson the same objectives get a lesson of their own.
        assert_ne!(after_ready, first);
        test.idle().await;
        assert_eq!(
            repo_lessons::list_lessons(&test.conn(), &course_id)
                .expect("listed")
                .len(),
            5
        );
        assert_eq!(client.requests().len(), 2);
    }

    #[tokio::test]
    async fn a_remedial_request_without_objectives_or_for_another_courses_lesson_is_rejected() {
        let (client, test) = recorded(Vec::<String>::new());
        let (course_id, lessons) = test.planned(4);
        let (other_course, other_lessons) = test.planned(4);
        let ask = |course: &str, after: &str, wanted: &[&str]| {
            test.generations
                .start_remedial(&test.context, course, after, &keys(wanted))
        };

        assert!(ask(&course_id, &lessons[0], &[]).is_err());
        assert!(ask(&course_id, &lessons[0], &[""]).is_err());
        assert!(ask(&course_id, &other_lessons[0], &["a"]).is_err());
        assert!(ask(&other_course, &lessons[0], &["a"]).is_err());
        assert!(ask(&course_id, "nope", &["a"]).is_err());

        for course in [&course_id, &other_course] {
            assert_eq!(
                repo_lessons::list_lessons(&test.conn(), course).expect("listed").len(),
                3
            );
        }
        assert_eq!(test.running(), 0);
        assert!(client.requests().is_empty());
    }

    #[tokio::test]
    async fn cancelling_a_remedial_lesson_resets_it_to_pending_even_in_a_depth_three_course() {
        let (client, test) = hanging([answer(&fixture(D3))]);
        let (course_id, lesson_id) = create_generation(&test.conn(), QUERY, 3).expect("created");
        let lesson_id = lesson_id.expect("a lesson");
        let id = test
            .generations
            .start_remedial(&test.context, &course_id, &lesson_id, &keys(&["a"]))
            .expect("started");
        until(|| client.sent() == 1).await;
        assert_eq!(test.lesson(&id).status, "generating");

        let mut handles = test.generations.cancel(&test.context, &course_id);

        assert!(handles.remove(0).await.is_err());
        assert_eq!(test.lesson(&id).status, "pending");
        assert_eq!(test.course(&course_id).status, "planning", "the course is not failed");
        assert_eq!(test.cancelled_logs(&course_id), [Some(id.clone())]);
        // Asking again for the same objectives uses the pending row and writes it.
        client.release.notify_one();
        let again = test
            .generations
            .start_remedial(&test.context, &course_id, &lesson_id, &keys(&["a"]))
            .expect("started");
        test.idle().await;
        assert_eq!((again, test.lesson(&id).status), (id, "ready".to_owned()));
    }

    #[tokio::test]
    async fn opening_a_failed_remedial_lesson_writes_it_again() {
        let (client, test) = recorded([REFUSAL.to_owned(), answer(&fixture(D3))]);
        let (course_id, lessons) = test.planned(4);
        let id = test
            .generations
            .start_remedial(&test.context, &course_id, &lessons[0], &keys(&["a"]))
            .expect("started");
        test.idle().await;
        assert_eq!(test.lesson(&id).status, "failed");
        assert_eq!(test.course(&course_id).status, "ready", "only the lesson fails");

        test.open(&id);
        test.idle().await;

        assert_eq!(test.lesson(&id).status, "ready");
        assert_eq!(client.requests().len(), 2);
        assert_eq!(test.lesson(&lessons[1]).status, "pending", "nothing pre-fetched");
        // A failed row is not an open one: asking for the same objectives again adds a lesson.
    }

    #[tokio::test]
    async fn cancelling_a_plan_fails_the_course_with_no_lessons() {
        let (client, test) = hanging(Vec::<String>::new());
        let (course_id, _) = create_generation(&test.conn(), QUERY, 5).expect("created");
        test.generations
            .start_course(&test.context, &course_id, None, QUERY.to_owned(), 5)
            .expect("started");
        until(|| client.sent() == 1).await;

        let mut handles = test.generations.cancel(&test.context, &course_id);

        assert!(handles.remove(0).await.is_err(), "the task was not aborted");
        assert_eq!(test.running(), 0);
        assert_eq!(test.course(&course_id).status, "failed");
        assert!(test.statuses(&course_id).is_empty());
        assert_eq!(test.cancelled_logs(&course_id), [None]);
        assert_eq!(test.last_event().message, CANCELLED);
    }

    #[tokio::test]
    async fn cancelling_a_depth_two_generation_fails_it_even_before_it_has_run() {
        let (_, test) = hanging(Vec::<String>::new());
        let (course_id, lesson_id) = create_generation(&test.conn(), QUERY, 2).expect("created");
        let lesson_id = lesson_id.expect("a lesson");
        test.generations
            .start_course(&test.context, &course_id, Some(lesson_id.clone()), QUERY.to_owned(), 2)
            .expect("started");

        test.generations.cancel(&test.context, &course_id);

        assert_eq!(test.course(&course_id).status, "failed");
        assert_eq!(test.lesson(&lesson_id).status, "failed");
        assert_eq!(test.cancelled_logs(&course_id), [Some(lesson_id)]);
    }

    #[tokio::test]
    async fn a_depth_two_generation_runs_through_the_registry_without_a_pre_fetch() {
        let (client, test) = recorded([answer(&fixture(D2))]);
        let (course_id, lesson_id) = create_generation(&test.conn(), QUERY, 2).expect("created");

        test.generations
            .start_course(&test.context, &course_id, lesson_id, QUERY.to_owned(), 2)
            .expect("started");
        test.idle().await;

        assert_eq!(test.course(&course_id).status, "ready");
        assert_eq!(test.statuses(&course_id), ["ready"]);
        assert_eq!(client.requests().len(), 1);
    }

    #[tokio::test]
    async fn cancelling_a_course_with_nothing_in_flight_changes_nothing() {
        let (_, test) = recorded(Vec::<String>::new());
        let (course_id, _) = test.planned(4);

        assert!(test.generations.cancel(&test.context, &course_id).is_empty());

        assert_eq!(test.course(&course_id).status, "ready");
        assert!(test.cancelled_logs(&course_id).is_empty());
        assert!(test.events.lock().expect("lock").is_empty());
    }
}
