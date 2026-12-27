# AI review against the code's own summary: 25 fixed cases, December 26, 2026

Cases and labels: `cases.ts` (written and committed before any run). Scorer: `score.ts`. Live answers came from the free models only, one request at a time: 50 of the 60 allowed (25 before the changes, 25 after). Raw answers aren't kept in the repo.

Development cases (19) shaped the prompt, the checker and one scorer rule. Held-out cases (6) were read once, after the last change to the prompt and the checker's scoring rules, and nothing was changed because of them. The same person wrote the cases, the labels and the code, so this isn't an independent test.

| Summary | Set | Shown | Right decision | Critical finding said | ...said first | Right next step listed | Claims the checker backs | Words |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Code, before | dev | 19/19 | 19 | 18 | 11 | 12 | 76/77 | 99 |
| Code, after | dev | 19/19 | 19 | 18 | 11 | 18 | 75/77 | 112 |
| AI, before | dev | 12/19 | 12 | 11 | 8 | 8 | 54/57 | 83 |
| AI, after | dev | 18/19 | 18 | 18 | 16 | 17 | 85/86 | 94 |
| Code, before | held out | 6/6 | 6 | 6 | 4 | 4 | 24/24 | 102 |
| Code, after | held out | 6/6 | 6 | 6 | 4 | 6 | 24/24 | 115 |
| AI, before | held out | 4/6 | 4 | 3 | 2 | 4 | 12/17 | 69 |
| AI, after | held out | 5/6 | 5 | 5 | 4 | 5 | 27/27 | 102 |

- "Shown": the rest fall back to the code's summary. Before: 9 of 25 requests got no answer (4 GLM timeouts, 5 Gemini 503s). After: all 25 answered; 2 answers were refused by the checker (one dev, GLM, doubts no fact raises; one held out, Groq, a refusal that was too strict).
- "After" is a chain of things: a new prompt, the checker putting back warnings the AI left out, and approved next steps. The AI's own decision was right in 14 of 19 dev answers (it said Skip four times and Worth a closer look once where the facts call for the other); code corrected all five.
- The AI's own words named the right next step in 12 of 19; the approved list gives the rest.
- Prohibited conclusions shown, dev: the scorer flags 2 after, both false alarms when read (two dealers named in one sentence with the right price; the ad's planted claim, called false). None held out.
- Identical outputs: none. Code's reasons are always the facts word for word.
- Latency (answered requests, median): GLM 10.5 s, Gemini 1.9 s, Groq 0.8 s. Code: none.

Checker attacks (`attacks.ts`), sentences let through as a reason: before 67 of 67 false and 22 of 22 true; after 0 of 67 false and 22 of 22 true.
