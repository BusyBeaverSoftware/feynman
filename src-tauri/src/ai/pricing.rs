//! What Claude calls cost (spec: Platform & Stack » Secrets, settings and cost metering): the
//! price of each model, and how many tokens a generation of each depth is expected to use.

use super::{Role, Usage};

/// USD per million tokens.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ModelPrice {
    pub input: f64,
    pub output: f64,
    pub cache_read: f64,
    pub cache_write: f64,
}

// Source: https://platform.claude.com/docs/en/about-claude/pricing, read 2026-12-08. Updated by
// hand. `cache_write` is the 5-minute price, the lifetime `client.rs` asks for. Haiku's prices are
// those for prompts up to 100,000 tokens; longer prompts cost more and are not modelled.
const PRICES: [(&str, ModelPrice); 3] = [
    (
        "claude-opus-5-5",
        ModelPrice {
            input: 4.0,
            output: 20.0,
            cache_read: 0.20,
            cache_write: 5.0,
        },
    ),
    (
        "claude-sonnet-5-5",
        ModelPrice {
            input: 2.0,
            output: 10.0,
            cache_read: 0.10,
            cache_write: 2.50,
        },
    ),
    (
        "claude-haiku-5-5",
        ModelPrice {
            input: 0.10,
            output: 0.50,
            cache_read: 0.01,
            cache_write: 0.125,
        },
    ),
];

/// PLACEHOLDER: USD for one 1024×1024 generated image. The image model is user-configured
/// (`media.imageModel`) and the spec names no price, so every model is charged this (DECISIONS.md #26).
pub const IMAGE_USD_PER_IMAGE: f64 = 0.08;

/// The cost of one generated image from `model`.
pub fn image_usd(_model: &str) -> f64 {
    IMAGE_USD_PER_IMAGE
}

pub fn price_for(model: &str) -> Option<ModelPrice> {
    PRICES.iter().find(|(name, _)| *name == model).map(|(_, price)| *price)
}

/// The table entry with the highest output price.
fn most_expensive() -> ModelPrice {
    PRICES
        .iter()
        .map(|(_, price)| *price)
        .max_by(|a, b| a.output.total_cmp(&b.output))
        .expect("the price table is not empty")
}

/// What `usage` costs on `model`. A model missing from the table is priced as the most expensive
/// one, so spend is not understated for it, and the gap is logged.
pub fn usd(model: &str, usage: &Usage) -> f64 {
    let price = price_for(model).unwrap_or_else(|| {
        eprintln!("feynman: no price for model {model}, using the most expensive one");
        most_expensive()
    });
    #[allow(clippy::cast_precision_loss)] // token counts are far below 2^52
    let part = |tokens: u64, per_million: f64| tokens as f64 * per_million / 1e6;
    part(usage.input_tokens, price.input)
        + part(usage.output_tokens, price.output)
        + part(usage.cache_read_input_tokens, price.cache_read)
        + part(usage.cache_creation_input_tokens, price.cache_write)
}

/// One expected call: its role, input tokens and output tokens (thinking included).
pub type ExpectedCall = (Role, u64, u64);

/// The calls a whole generation of `depth` is expected to make; none for an unknown depth.
///
/// PLACEHOLDER token counts, chosen so that the default models give the spec's estimates
/// (Scope & Budget » Depth levels). Replace them with measured ones (DECISIONS.md, #75).
pub fn expected_calls(depth: u8) -> Vec<ExpectedCall> {
    // A planner call for the course plan, then one writer call per lesson.
    let course = |plan: ExpectedCall, lesson: ExpectedCall, lessons: usize| {
        let mut calls = vec![plan];
        calls.resize(1 + lessons, lesson);
        calls
    };
    match depth {
        1 => vec![(Role::Writer, 1_000, 900)],
        2 => vec![(Role::Planner, 2_500, 2_500)],
        3 => vec![(Role::Planner, 5_000, 9_000)],
        4 => course((Role::Planner, 3_000, 4_000), (Role::Writer, 6_000, 11_500), 4),
        5 => course((Role::Planner, 5_000, 12_000), (Role::Writer, 10_000, 12_000), 20),
        _ => Vec::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn usage(input: u64, output: u64, cache_read: u64, cache_write: u64) -> Usage {
        Usage {
            input_tokens: input,
            output_tokens: output,
            cache_read_input_tokens: cache_read,
            cache_creation_input_tokens: cache_write,
        }
    }

    #[test]
    fn every_default_model_has_a_price() {
        for role in [Role::Planner, Role::Writer, Role::Grader] {
            assert!(price_for(role.default_model()).is_some(), "{role:?}");
        }
    }

    #[test]
    fn each_kind_of_token_is_charged_at_its_own_price() {
        let million = 1_000_000;
        for (counts, expected) in [
            (usage(million, 0, 0, 0), 2.0),
            (usage(0, million, 0, 0), 10.0),
            (usage(0, 0, million, 0), 0.10),
            (usage(0, 0, 0, million), 2.50),
        ] {
            let cost = usd("claude-sonnet-5-5", &counts);
            assert!((cost - expected).abs() < 1e-9, "{counts:?}: {cost}");
        }
    }

    #[test]
    fn an_unknown_model_is_priced_as_the_most_expensive_one() {
        let counts = usage(1_000, 2_000, 3_000, 4_000);

        assert_eq!(price_for("claude-unheard-of"), None);
        let cost = usd("claude-unheard-of", &counts);

        assert!((cost - usd("claude-opus-5-5", &counts)).abs() < 1e-12);
    }

    #[test]
    fn courses_plan_once_then_write_each_lesson() {
        for (depth, lessons) in [(4, 4), (5, 20)] {
            let calls = expected_calls(depth);

            assert_eq!(calls.len(), 1 + lessons);
            assert_eq!(calls[0].0, Role::Planner);
            assert!(calls[1..].iter().all(|call| call.0 == Role::Writer));
        }
        assert!(expected_calls(0).is_empty());
        assert!(expected_calls(6).is_empty());
    }
}
