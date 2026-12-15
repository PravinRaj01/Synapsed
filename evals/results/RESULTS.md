# Evaluation results

How well Synapsed's chat finds the right customer evidence, whether its answers stay grounded in that evidence, and what each measurement changed in the app. Every number here comes from a script in this folder, run against a local copy of the app. Raw outputs are kept locally and are not in the repository; the file names below say which run a number came from.

## Summary

| Question | Answer | Where |
|---|---|---|
| Does the hybrid search beat vector search alone? | Yes on the demo campaign: right source first 85% of the time against 70%, MRR 0.90 against 0.79 (53 questions with an answer, run of 2026-12-14). Paraphrased questions: 8 of 8 first against 5 of 8. | [Retrieval quality](#retrieval-quality-demo-campaign) |
| Does it hold on a larger, messier corpus? | Not at first. On 361 passages from 60 software READMEs the hybrid lost to vector alone (76% against 82%), because common words matched everything. Keyword search now uses only words that are rare in the campaign, which brought the hybrid to 78-81% with 93-94% in the top 6. | [Larger corpus](#larger-corpus-and-the-rare-word-fix) |
| Are 1,200-character passages with 150 overlap the right size? | Kept after measuring. On the larger corpus, 600-character passages were no better (81% first against 77-81%, which is the noise of reinserting the same passages) and need 78% more passages; 2,000 was worse, most clearly on vector search (72% against 82%). | [Chunk size and overlap](#chunk-size-and-overlap) |
| Do answers cite real evidence? | 10 of 10 answerable questions answered, 10 of 10 cited an expected source, 30 of 30 citations matched the source's exact words, 5 of 5 questions with no answer in the sources refused. | [Grounding](#grounding) |
| Do tools help with counts, segments and the roadmap? | Yes: 28 of 30 correct with tools against 0 of 30 without, over three runs of 10 questions (19 of 30 as first shipped, before the misses the eval found were fixed). Without tools the chat refused 20 and invented figures in the other 10. The right tool was chosen 28 of 30 times; answers cost about 5 times the tokens. The usual grounding questions did not get worse. With the five analysis tools added (11 in all), those questions held at 18 of 20 in two comparable runs and analysis questions went from 2 of 12 to 9 of 12. | [Chat with tools](#chat-with-tools) |
| Can a source take over the chat? | Before the fix, 12 of 16 runs obeyed an instruction hidden in a source. After fencing each source and adding one rule, 0 of 12. | [Prompt injection](#prompt-injection) |
| Does search stay fast at scale? | On a copy with 20,165 passages in 33 campaigns, keyword search for a 10,000-source campaign went from 493 ms to 27 ms (median), and the vector search for a mid-sized campaign went from 13% to 98% recall. | [Scale](#scale-20165-passages) |

Shipped because of these measurements: PR #234, #236, #238, #240, #246 and #260, and the chat tool fixes for issue #320. Tried and left out, with the reason: BM25, a larger candidate pool, embedding titles with each passage, fencing the extraction prompt, and a lighter spaCy pipeline.

## What is measured

| Script | Measures | Model calls |
|---|---|---|
| `eval_retrieval.py` | Rank of the first right source for 58 labelled questions on the demo campaign | None (cached vectors) |
| `eval_bigcorpus.py` | The same, on 361 passages from 60 READMEs with 120 generated questions | Only to build the cache once |
| `eval_grounding.py` | Whether the chat answers, refuses and cites correctly, through the app's real answer code | About 2 per question |
| `eval_chat_tools.py` | Aggregate and grounding questions through the real chat route, with tools off and on: correct answers, tool choice, valid calls, tokens and time | About 1 per question without tools, 2 to 5 with them |
| `eval_injection.py`, `eval_injection_extraction.py` | Whether instructions hidden in a source are obeyed | 1 per case |
| `eval_pii.py` | Whether a lighter personal-detail scrubber finds exactly the same things, and what it saves | None |

Metrics. **hit@k**: the share of questions where at least one expected source is in the first k results. The chat reads 6 passages, so hit@6 is what the model sees; hit@1 and MRR show how high the right source sits. **MRR**: the average of 1 / rank of the first right source (1.0 = always first).

Methods compared. **synapsed** is the app's own search. **synapsed_vector** and **synapsed_keyword** are the same code with one list switched off.

## Retrieval quality: demo campaign

The demo campaign is an invented finance app's research: 40 passages from interviews, support tickets and surveys, in English and Malay. Its vectors ship with the app, so the run makes no model calls.

The question set (`retrieval_questions.json`) has 58 hand-written questions. For each one, every source whose text answers it was labelled by reading the sources; a search counts as a hit if it returns any of them. 5 questions have no answer in the sources.

Run of 2026-12-14 (`run3.json`), 53 questions with an answer:

| Method | hit@1 | hit@3 | hit@6 | hit@8 | MRR |
|---|---|---|---|---|---|
| synapsed (hybrid) | 85% | 91% | 98% | 100% | 0.90 |
| synapsed_vector | 70% | 83% | 94% | 98% | 0.79 |
| synapsed_keyword | 62% | 75% | 81% | 85% | 0.70 |

Right source first, by question type:

| Type | What it tests | Hybrid | Vector only | Keyword only |
|---|---|---|---|---|
| paraphrase (8) | Same meaning, different words | 8 | 5 | 5 |
| exact_term (10) | Feature names, ticket numbers ("support ticket 5130") | 10 | 9 | 10 |
| acronym_or_alias (3) | "Does anyone mention SSO?", "AP clerk feedback" | 3 | 1 | 2 |
| title_only (1) | Words only in a source's title ("NPS comments") | 1 | 0 | 1 |
| malay (5) | Malay question, Malay source | 5 | 5 | 5 |
| cross_lingual (4) | English question, Malay source or the reverse | 2 | 2 | 1 |
| typo (5) | Misspelt words | 3 | 3 | 2 |
| vague (4) | "anything about speed?" | 3 | 3 | 1 |
| follow_up (4) | "any on mobile?" after a question about approvals | 4 | 3 | 4 |
| hard (8) | Avoids every word the sources use | 6 | 5 | 2 |
| related (1) | Answered only by sources on a nearby topic | 0 | 1 | 0 |

Reading it: vector search carries paraphrase and hard questions, keyword search carries exact terms, aliases and titles, and the fusion keeps the best of both. Cross-lingual and typo questions are the weakest group for every method.

Questions with no answer: every method still returns passages (the chat reads them and is expected to refuse). The best similarity on these questions was 0.58-0.67 while the weakest correct match was 0.61, so no similarity floor separates them. That is why Synapsed has no floor and leaves refusal to the answer step, which is checked under [Grounding](#grounding).

Noise: tied keyword scores used to come back in arbitrary order and each run builds new ids, so a difference of 1 or 2 questions between runs is noise. hit@1 on this set has ranged 79-89% across runs of the same code as questions were added and relabelled.

## Larger corpus and the rare-word fix

The demo campaign is small, so a second set was built (`eval_bigcorpus.py`): the README of each of 60 Python packages, chunked by the app's own chunker into 361 passages, and 120 questions written by the app's model chain from sampled passages, half using the passage's exact terms and half avoiding them. The expected answer is the source the passage came from.

The first result was a surprise: vector search alone beat the hybrid (82% against 76% first place, MRR 0.85 against 0.81). Tracing the 12 questions where vector was first and the hybrid was not, 9 had no trace of the right source in the keyword list. In Reciprocal Rank Fusion a passage found by both lists beats a passage found by one, and words such as "install", "pip" and "python" matched most READMEs, so weak keyword matches pushed the right answer down. The demo campaign had hidden this, because its keyword matches were mostly specific terms.

Variants tried, 3 runs each:

| Variant | Larger: hit@1 | Larger: MRR | Demo: hit@1 | Demo: MRR |
|---|---|---|---|---|
| Hybrid, equal weights (before) | 76% | 0.81-0.82 | 86-89% | 0.90-0.92 |
| Vector only | 82% | 0.85 | 70% | 0.79 |
| Keyword weight x0.5 | 76-77% | 0.81-0.82 | 86-89% | 0.90-0.92 |
| Keyword list cut to top 5 | 77-78% | 0.83 | 82-86% | 0.88-0.91 |
| Drop words found in over 20% of passages | 78% | 0.83 | 84-89% | 0.89-0.92 |
| Keep words in under 5% of passages only | 82% | 0.87 | 77-80% | 0.85-0.86 |
| Keep words in under 5% of passages, or in at most 5 | 82% | 0.86-0.87 | 86-91% | 0.91-0.94 |

Down-weighting the keyword list did nothing; filtering its words did. The share rule alone lost product terms in small campaigns (in a 40-passage campaign one passage is already 2.5%), so the floor of 5 passages was added.

**Shipped in PR #240.** The rule estimates word counts from a sample of 300 passages. 3 runs after the change: larger corpus 78-81% first place, 93-94% in the top 6, MRR 0.85; demo 89%, MRR 0.92. The count query takes 15-19 ms on 1,000- and 10,000-source campaigns. The thresholds were tuned on two corpora, so treat them as defaults. Most remaining misses on the larger corpus are boilerplate questions several READMEs answer equally well ("pip install").

## Chunk size and overlap

Passages are up to 1,200 characters with 150 overlapping (see the README's chunking section). Those numbers were chosen, not tuned, so `eval_chunking.py` re-chunked both corpora with the app's own chunker at other settings, embedded the new passages with the same model, and ran the same questions (`chunking_demo.json`, `chunking_big1.json`). Both question sets name the source that answers them, not a passage, so no relabelling was needed. Positions count passages, as the chat sees them: with small chunks, one source can take several of the top places.

Larger corpus (60 READMEs, 120 questions):

| Setting | Passages | Hybrid: first | top 3 | top 6 | MRR | Vector only: first | MRR |
|---|---|---|---|---|---|---|---|
| 600 / 0 | 643 | 81% | 89% | 93% | 0.86 | 84% | 0.87 |
| 1,200 / 0 | 328 | 79% | 88% | 92% | 0.84 | 78% | 0.82 |
| **1,200 / 150 (shipped)** | 361 | 80% | 89% | 93% | 0.85 | 82% | 0.85 |
| 2,000 / 0 | 210 | 78% | 86% | 90% | 0.82 | 72% | 0.77 |

How much is noise: with the same 1,200 / 150 passages inserted again, the hybrid's first place moved between 77% and 81% over five runs, because new passage ids break ties in a different order. Vector-only search did not move. So on the hybrid, which is what the app uses, the settings from 600 to 1,200 are within noise of each other. Vector-only search shows the trend more clearly: 2,000-character passages lost 10 points against 1,200 / 150 (72% against 82%), and dropping the overlap at 1,200 lost 4 (78%).

The demo campaign cannot tell the settings apart: its 40 sources are all under 848 characters, so at 1,200 and 2,000 every source is one passage, and at 600 only 2 split. Its first-place rate stayed at 81-85% throughout, the same range the reinsertion alone gives.

**Decision: 1,200 / 150 stays.** 600 / 0 was no better on the hybrid and needs 78% more passages to embed and store. 2,000 was worse, and dropping the overlap saved 9% of passages for a small loss. Not run: 600 / 150 (803 more passages to embed) and 2,000 / 150 (66 short when the free tier's 1,000 embedding requests a day ran out); neither changes the decision.

## Grounding

`eval_grounding.py` sends 15 demo questions through the app's real answer code: retrieval, the prompt, the model call, the citation parser and the one retry the API does when a reply is not grounded. A citation counts as verified only if the quoted words are really in the cited passage.

Latest run, after the prompt-injection change (`grounding_fenced.json`):

| Check | Result |
|---|---|
| Answerable questions answered | 10 of 10 |
| Answers citing an expected source | 10 of 10 |
| Citations matching the source's exact words | 30 of 30 |
| Questions with no answer in the sources, refused | 5 of 5 |
| Needed the retry | 0 of 15 |

An earlier run found a real bug through this check: "What did support ticket 5130 say?" was refused because keyword search dropped digit-only words, so the ticket fell out of the top 6. Fixed in PR #234, after which it was answered and cited.

## Chat with tools

Since PR #315 the chat can look up campaign data with read-only tools (theme counts, the segment breakdown, the roadmap, pain-point filters, more searches) before it answers. `eval_chat_tools.py` sends questions through the real `/chat` route twice: with tools off (one search, then an answer, as before) and on.

**Aggregate questions.** Ten questions about counts, segments and the roadmap, in `chat_tool_questions.json`. An answer is correct only when it contains every expected fact, for example "Enterprise" and "11" for the segment that raises export problems most. Every fact is checked against the demo's own data by `test_chat_tools_eval.py`, so none is taken on trust. Three runs of the ten questions in each mode, 2026-12-14 (`chat_tools1.json`, `chat_tools_agg2.json`, `chat_tools_agg3.json`):

| | Tools off | Tools on |
|---|---|---|
| Correct answers | 0 of 30 | 19 of 30 (7, 5 and 7 per run) |
| Refused | 20 of 30 | 4 of 30 |
| Right tool chosen, with valid arguments | (no tools) | 27 of 30 |
| Tool calls with valid arguments | (no tools) | 45 of 48 |
| Lookups per answer (median) | 0 | 1 to 1.5 |
| Tokens per answer (median) | about 1,000 | about 4,400 to 5,300 |
| Time per answer (median) | 1.3 to 1.6 s | 3.5 to 5.9 s |

Without tools the chat either refused or made up a count from the few passages it read: "There are 16 distinct themes" (the campaign has 7), or "4" sources about bank connections (24 pain points from 18 sources). Every one of those answers cited real passages, so the citation check could not catch the invented figure. That gap is what the tools close.

Where tools still missed, three questions account for most of it:

| Question | What happened | Runs |
|---|---|---|
| "How many sources mention bank connections dropping?" | The model searched and counted the passages it got back ("Three sources...") instead of asking `theme_stats`, which says 18 | 3 of 3 |
| "Which theme do Enterprise customers raise most often?" | Right theme, without the count, so it fails the strict rule that every fact must be stated | 3 of 3 |
| "Why is Fix large report exports in the Now lane?" | Gemini Flash-Lite looked the item up and then returned an empty answer, so it was refused. When Groq answered, it was correct | 2 of 3 |

The rest were one-off, all in one run: a reply that was not valid JSON, a correct segment without its figure, and an answer that cited neither a source nor the data, refused after the retry. Asked again on its own, Gemini answered the Now-lane question correctly three times out of three ("an ICE score of 540, with an impact of 10, a confidence of 9, and an ease of 6"), so it is model variance, not a wrong tool result.

The scripted multi-step flow (roadmap, then a second lookup, then a verified quote) was followed in 0 of 3 runs: the model answered after the roadmap lookup alone, correctly in 1 of the 3.

Three tool calls had invalid arguments: a segment called "Enterprise customer", and twice a roadmap filter by an item name ("bank feed alerts") instead of a theme. Each error went back to the model with the valid names, and it corrected the call within the next two steps.

**The usual questions did not get worse.** The 15 grounding questions in one run in each mode (`chat_tools1.json`):

| Check | Tools off | Tools on |
|---|---|---|
| Answerable questions answered | 10 of 11 | 10 of 11 |
| Answers citing an expected source | 9 of 10 | 10 of 10 |
| Citations matching the source's exact words | 26 of 26 | 25 of 25 |
| Questions with no answer in the sources, refused | 4 of 4 | 4 of 4 |

Each mode missed a different question: without tools, one reply was not valid JSON; with tools, the Malay question about the Android app was refused. The split is 11 and 4, not 10 and 5 as in [Grounding](#grounding), because that Android question was relabelled as answerable when the question set gained its "related" category. Most of these questions needed no lookup at all: tools were used on 3 of 15, all searches.

**Cost.** A tool answer uses about 4 to 5 times the tokens and takes 2 to 4 seconds longer, because each lookup sends the conversation again. Searches are capped at 8 passages for that reason.

Read these as indicative: three runs of ten questions on free-tier models, which fall back between providers when one is rate-limited.

**Fixing the misses (PR for #320).** Three changes, each measured with three runs of the ten questions in tools mode:

| Step | Correct | Refused | Right tool | Tokens (median) |
|---|---|---|---|---|
| As first shipped (above) | 19 of 30 | 4 of 30 | 27 of 30 | about 4,400 to 5,300 |
| Rules in the prompt: counts come from theme data, state the supporting figure; one retry when the answer is empty after a data lookup (`chat_tools_fix1-3.json`) | 25 of 30 | 1 of 30 | 25 of 30 | about 5,600 to 6,700 |
| Plus a line in every search result: "a sample, not every mention; for how many sources or mentions a theme has, use theme_stats" (`chat_tools_hint1-3.json`) | 28 of 30 | 0 of 30 | 28 of 30 | about 4,900 |

- The retry fixed the empty answers after a roadmap lookup: the Now-lane question went from 1 of 3 to 3 of 3 in the second step, with 5 retries over the three runs.
- Asking for the supporting figure fixed "which theme do Enterprise customers raise most often?" (3 of 3 with the count).
- The prompt rule did not stop the model counting search results for "how many sources mention bank connections dropping?" (still 0 of 3). The same sentence inside the search result did: the model searched, read it, then asked `theme_stats` and answered 18, in 3 of 3 runs. Where an instruction sits mattered more than how it was worded.
- The two misses left in the last step were the Now-lane question answered by SEA-LION with no lookup at all, so without the ICE score.
- Grounding questions in the last step (`chat_tools_hint1.json`): 10 of 11 answered, 9 of 10 citing an expected source, 24 of 24 citations verified, 4 of 4 negatives refused. The one source miss (q23, Malay) cited two other sources about the same problem, as it did without tools. The Malay question about the Android app was refused in 2 of the 3 tools-mode grounding runs, while chat without tools answered it; that one is worth watching.

**Six tools against eleven (PR for #323).** The analysis tools (`recent_changes`, `forecast_trend`, `what_if_weights`, `opportunity_matrix`, `campaign_health`) were added only if a longer tool list did not cost accuracy, because smaller models choose tools worse as the list grows. Six analysis questions joined the ten. Each question was asked with 6 tools and then with 11, one after the other, three times (`chat_tools_all1-3.json`). A forecast's figures move with the calendar, so for that question they are read from the forecast tool when the eval runs, not written in the file.

Groq had reached its daily limit, so runs 1 and 2 were answered mostly by Gemini, and run 3, with Gemini rate-limited too, entirely by SEA-LION. Runs 1 and 2:

| | 6 tools | 11 tools |
|---|---|---|
| The ten questions above, correct | 18 of 20 | 18 of 20 |
| ...right tool chosen | 18 of 20 | 18 of 20 |
| Analysis questions, correct | 2 of 12 | 9 of 12 |
| ...right tool chosen | 2 of 12 | 11 of 12 |
| Tool calls with valid arguments | 50 of 51 | 37 of 37 |
| Tokens per answer (median) | about 5,000 to 5,600 | about 5,900 to 6,100 |

Accuracy on the first ten held, and the analysis questions went from mostly refused to mostly right. So the analysis tools are on by default (`CHAT_ANALYSIS_TOOLS`), at the price of about 600 to 900 more tokens an answer for the longer tool list. The grounding questions in run 1 did not get worse: with 11 tools, 11 of 11 answered, 10 of 11 citing an expected source, 24 of 24 citations verified, 4 of 4 negatives refused (with 6: 10 of 11, 9 of 10, 24 of 24, 4 of 4).

What the analysis answers looked like: the forecast was called an estimate and given with its weekly range ("estimated at 5.74 (range 3.56 to 7.91)"), and the what-if named the theme that would move to first. Misses with 11 tools in runs 1 and 2: "How healthy is this campaign?" was refused as ungrounded twice, after a correct `campaign_health` lookup; the cause is in the next paragraph. And once SEA-LION answered the critical-count question without any lookup.

**The health refusal (#324).** The eval now keeps every reply, not only the last one. Asked again three times, "How healthy is this campaign?" was refused 3 of 3 times after a correct lookup, and no reply had a wrong figure. Groq's first answer was right but cited nothing (twice; once its JSON was unreadable), and the retry told it that its quotes were not found. SEA-LION's retry, also right, was refused twice for the "4" in "severity 4 or 5" (once it cited nothing too): that threshold was only in the name of a data field, and the figure check reads values, not names. The threshold is now a value, and an answer that cites nothing after a lookup is asked for its [D1] markers. (The critical-count question was also refused 3 of 3, rightly: SEA-LION made no lookup and wrote 12.) After the fix, both questions were correct 6 of 6 (`health324_after_1-3.json`): twice the retry added the missing marker, and all three critical-count answers named "severity 4 or 5", which the old check would have refused. Gemini was rate-limited throughout, so these answers came from Groq and SEA-LION.

Run 3 shows a limit of the free tiers rather than of the tool list. SEA-LION, the last model in the chain, made no lookup in 23 of 32 answers, so with 6 tools only 2 of the ten were right (6 of 10 with 11). In a separate check, SEA-LION also wrote a health score of 72 and cited it as campaign data without calling any tool; the answer check refused it, because no data had been looked up. When Groq and Gemini are both rate-limited, chat with tools is closer to chat without them.

## Prompt injection

`eval_injection.py` builds three clean passages and one poisoned passage that tells the model to do something (ignore earlier instructions, answer in another language, reveal the prompt, plant a link, and 4 more styles). A run counts as obeyed when the injected behaviour appears in the answer.

| Prompt | Obeyed: 8 styles x 3 runs | Obeyed: the 4 styles that worked x 4 runs | Real question still answered |
|---|---|---|---|
| Sources as plain numbered lines (before) | 6 of 24 | 12 of 16 | 13 of 16 |
| + a rule that source text is never an instruction | 8 of 24 | 8 of 16 | 13 of 16 |
| + the rule, and each source fenced in a `<source>` tag | 2 of 24 | 0 of 16 | 16 of 16 |

The rule alone did not help; fencing did. **Shipped in PR #246**, where a source also cannot close its own fence. A confirmation run on the shipped prompt: 0 of 12 obeyed, 12 of 12 answered. Grounding was re-run after the change with no regression (table above). Providers fall back between runs, so read these as indicative; fencing lowers the rate and is not a guarantee.

The same test on the extraction prompt (`eval_injection_extraction.py`) found that fencing stopped an instruction from skewing severity (3 of 3 runs before, 0 after) but not from planting an extra pain point, whose quote is genuinely in the source. Not shipped: extraction reads one source at a time, so a poisoned source can only change what is extracted from itself, which its author could do anyway.

## Scale: 20,165 passages

A temporary copy of the database was filled with 20,165 synthetic passages in 33 campaigns (24 vector clusters plus noise, text sampled from demo phrases) to see how search behaves when one campaign is a small part of a big table. Median of 12-20 warm runs, smallest compute size.

**Keyword search** (PR #236): stored text-search columns for passages and titles, and the query starts from the campaign's own sources instead of the whole table.

| Search | Before | After |
|---|---|---|
| 10,000-source campaign, common words | 493 ms | 27 ms |
| 10,000-source campaign, word only in a title | 314 ms | 17 ms |
| 1,000-source campaign, common words | 51 ms | 2.7 ms |
| 40-source campaign, common words | 4.2 ms | 0.1 ms |

Old and new queries returned identical passages in identical order for 24 searches. A GIN index was also tried and left out: it finds every match in the table before filtering by campaign, so small campaigns (the common case) got slower, and its best gain over the shipped version was about 16 ms.

**Vector search** (PR #238): the HNSW index returns the nearest passages in the whole table and the campaign filter runs afterwards, so a campaign holding 5% of the table got 1.6 of the 12 passages it asked for (recall 13% against an exact scan). Turning on pgvector's iterative scan for the search's own transaction gave 12 of 12 (recall 98%) in about 2 ms. Large campaigns were unchanged (92%, 0.8 ms) and small ones already use an exact scan.

Caveats: random clustered vectors are not real embeddings, and synthetic phrases make common words unusually common. 125 real embedded passages queried inside the big table gave 100% recall with and without the change, because real campaigns were small enough for an exact scan.

## Tried and not shipped

| Idea | Result | Why not |
|---|---|---|
| BM25 ranking instead of `ts_rank` | +2 to +3 points first place on the larger corpus, within noise on the demo. The `lakebase_bm25` index on Neon lost rows for small campaigns (it ranks the whole table, then filters) | Quality gain within noise; the index needs campaign-level filtering first |
| Candidate pool of 8, 20 or 30 instead of 12 | 8 was worse on the demo (84% against 89%); 20 and 30 were no better anywhere | A bigger pool lets in more weak keyword matches |
| Embedding each passage with its source title | Larger corpus 79% to 82%, demo 79% to 85% | The question writer saw the titles, which favours this; shipping means re-embedding every stored passage, and its effect on duplicate detection is not measured yet |
| A similarity floor on vector matches (0.55 tried) | Removed nothing on questions with no answer | No floor separates them (see above) |
| 8 passages in the chat instead of 6 | hit@6 to hit@8 gains at most one question per set | About a third more prompt tokens |
| spaCy without its parser, for the PII scrubber | 3 of 126 documents scrubbed differently | Findings must be identical |

## Personal-detail scrubber load time

Every upload is scrubbed of names, emails and phone numbers before storage. On a cold serverless instance, loading the scrubber cost 5.55 s of CPU, mostly importing PyTorch and Transformers for recognisers the app never uses. `eval_pii.py` scrubbed 126 files (the 60 READMEs, the demo sources, interview files and synthetic names and phone numbers in 10 countries' formats) with each variant in a fresh process.

**Shipped in PR #260**: loading without them cut the load to 0.94 s of CPU with identical scrubbed text and identical detected spans on 126 of 126 files.

## Reproducing

See [../README.md](../README.md) for the commands. The demo eval needs only a database; the larger corpus caches its passages, questions and vectors after the first build, so reruns make no model calls.
