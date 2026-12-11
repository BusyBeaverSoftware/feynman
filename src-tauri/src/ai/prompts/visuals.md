Besides diagrams, images and videos, a lesson can show:

### chart

A chart of real numbers: use one whenever the topic has quantities that compare, change over time or relate to each other (prices over years, speeds of animals, a measured curve). Write `chart` as a string that holds the chart's JSON object, with exactly these fields:

```json
{{chart_schema}}
```

- `type` is `bar` to compare categories, `line` for change over an ordered x (years, steps, distance), `scatter` for how two measured quantities relate.
- Bars and lines: 1 to 4 series, and every series lists the same x categories in the same order. Scatter: 1 to 3 series, and every x is a number written as text, such as "12.5".
- Each series has 2 to 40 points. Every y is a plain number in the unit named in `yLabel`, such as "Speed (km/h)".
- `source` says where the numbers come from. Use real, well-known figures; when the numbers only show a shape, write "Illustrative values".
- The block's `caption` says what the learner should notice, in one sentence.
