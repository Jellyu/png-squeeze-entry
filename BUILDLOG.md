# Build log — png-squeeze-01-run-20261127

## Approach

main.ts decodes the supplied PNG to exact RGBA samples, including RGB values under zero alpha. It measures opacity, greyscale, and distinct RGBA colours, then tests palette, grey, grey+alpha, RGB, or RGBA forms as appropriate. For palettes it tries count, luminance, RGB, and first-seen ordering; when the image is not grey it stops after palette candidates. It generates fixed and row-adaptive PNG filters (minimum signed residual and distinct-byte-pair heuristics), compresses candidates with Node zlib, and writes the smallest valid PNG with correct CRCs and a single IDAT stream.

The image-level choices are deterministic. If optimization throws for an instance, the program copies that instance's supplied PNG as a valid fallback.

## Practice iterations

| Iteration | Search | Runtime | Total score |
| --- | --- | ---: | ---: |
| Fixed-Paeth baseline | House baseline: RGBA, fixed Paeth, level 9 | 3.23 s | 420,399 |
| Adaptive v1 | Palette/grey/RGB/RGBA forms, four palette orders, fixed and adaptive filters, four zlib settings | 30.06 s | 702,423 |
| Memory-level experiment | Added level-9 memLevel 9 trials | 51.25 s | 702,481 |
| Final | Level-9 memLevel 8: default, filtered, and RLE strategies | 28.18 s | 702,423 |

The memory-level experiment saved 45 bytes on one alpha instance, worth 58 total points, but left too little runtime margin. The final version retains the three faster level-9 strategies. The practice set was run again after the final source edits: all answers were exact, score was unchanged, and output bytes matched the prior final run.

## Per-instance results

| ID | Theme | Baseline bytes | Baseline points | Final bytes | Final points |
| --- | --- | ---: | ---: | ---: | ---: |
| i001 | flat | 25,099 | 98.174 | 12,496 | 718.370 |
| i002 | rich | 59,994 | 606.962 | 51,852 | 705.539 |
| i003 | alpha | 107,297 | 670.343 | 106,527 | 675.101 |
| i004 | grey | 159,860 | 369.051 | 109,665 | 671.828 |
| i005 | flat | 30,157 | 256.428 | 16,552 | 742.251 |
| i006 | rich | 203,550 | 600.987 | 178,606 | 690.732 |
| i007 | alpha | 78,176 | 522.608 | 60,935 | 701.404 |
| i008 | grey | 44,018 | 238.641 | 24,897 | 714.158 |

## Runtime and remaining losses

The final practice run took 28.46 seconds on the local Node 24 environment, against the 60-second total budget. All eight outputs passed the kit checker and decoded pixel-exactly. The lowest final columns are grey i004 (671.828 points), alpha i003 (675.101), and rich i006 (690.732). Their final files are already close to the scale compressor's sizes (109,665 vs 110,521; 106,527 vs 107,892; and 178,606 vs 185,295 bytes, respectively). The remaining gap is mainly the limits of zlib's deflate search and the row-filter heuristics; this implementation does not brute-force each row's filter against actual deflate size.

The local runtime is measured with Node 24; the grading runtime is Node 22. The fixed dimensions and bounded per-image search keep work deterministic, but zlib performance can vary by Node build.

## Round 2

| Iteration | Search | Result | Runtime |
| --- | --- | --- | ---: |
| Sampled greedy row filters | Tried three per-row residual entropy estimates over every existing form, then measured each stream with default and filtered level-9 deflate | No candidate beat the existing fixed/adaptive filters; greedy streams were larger on the leading cases | About 30 s for the experiment |
| Fixed Huffman deflate | Tried `Z_FIXED` over cached existing filtered streams | Larger than the retained default/filtered candidates; no change | Stopped after confirming the leading candidates were larger |
| Final verification | `grade-local --driver process --worktree` | 702,423; all 8 instances valid; identical per-instance results to round 1 | 61.95 s for two executions (about 31 s per execution) |

Round 2 did not beat the submitted 702,423 score. Per-theme point deltas versus round 1 were flat +0.000 for flat (i001/i005), rich (i002/i006), alpha (i003/i007), and grey (i004/i008). The official scorer output was 702,423 with i001 718.370, i002 705.539, i003 675.101, i004 671.828, i005 742.251, i006 690.732, i007 701.404, and i008 714.158. The round-1 encoder remains in `main.ts`.

## Round 3 — custom deflate

Kept the custom encoder in `main.ts`: verified practice score **733,930**, up **31,507** from 702,423. All eight images improve. Complete PNG output drops from 561,530 to 534,956 bytes, saving **26,574 bytes (4.73%)**. This is a useful gain, but remains below the reported 798k+ leaderboard range.

### Design

The round-1 colour-model, filter, and three-strategy zlib search is unchanged. It first completes and writes all eight round-1 PNGs, retaining each winner's exact filtered bytes. Its selected zlib stream is inflated and compared with those bytes. The custom engine then processes RGB/RGBA candidates first, descending by their existing compressed size, followed by grey/palette candidates. A custom stream replaces a baseline only after finishing, passing an inflate/byte comparison, and measuring strictly smaller.

The encoder is handwritten RFC 1951/RFC 1950 code using Node built-ins and plain JavaScript-compatible TypeScript. Match finding uses a three-byte hash, 65,536 hash heads, a 32 KiB distance limit, at most 96 chain links per position, and up to four progressively longer/nearer match candidates. It reuses guaranteed match lengths from the previous position for both the longest and nearest match, while preserving the longest candidate when the candidate array fills.

A greedy longest-match parse seeds per-block literal/length and distance frequencies. Backward shortest-path parsing runs twice, recomputing the entropy costs after the first parse, with pseudocounts for unseen symbols. To meet the runtime target, its edge set includes lengths 3–18, length-code range ends, and the longest match and its preceding two lengths. This is optimal over that bounded candidate graph, rather than an exhaustive Zopfli parse. Equal-length match candidates with more expensive distances are pruned without changing results. Roughly 128 KiB blocks end on seed-token boundaries; matches retain history across blocks.

Emission includes canonical Huffman codes with maximum lengths 15 (literal/length and distance) and 7 (the 19-symbol code-length alphabet), code-length RLE symbols 16/17/18, bit-reversed codes, extra bits, block headers, byte alignment, and Adler-32. Each block compares dynamic, fixed, and stored bit costs. Each completed DP pass produces and verifies a complete zlib candidate; the smaller completed pass is retained, including when refinement is interrupted.

### Iterations

| Experiment | Observation |
| --- | --- |
| Initial bounded DP, two passes, 96-link chains, 128 KiB blocks | All eight streams round-tripped; saved 25,995 bytes, but about 19 s custom work put the combined run above the 45 s target |
| One DP pass / 64-link chains | Faster, but materially weaker; e.g. i006 was 175,666 IDAT bytes versus 172,239 with two passes / 96 links at that stage |
| 64 KiB blocks, same 96 links / two passes | Lost 210 bytes on i006 and 500 on i003 versus 128 KiB; no gain on i004 |
| 256 KiB blocks / 48-link chains | Did not beat the retained configuration overall; shallower chains also lost compression at 128 KiB |
| Exact all-length DP via an online sparse range-minimum table | Saved only a few hundred additional bytes at that stage but took about 28.5 s for the custom work alone; rejected |
| Reuse nearest-match lengths; preserve longest candidate | Reduced match work and improved final savings to 26,574 bytes |
| Prune identical-length DP edges with more expensive distances | Preserved every output byte; reduced standalone custom work to about 13.9 s |
| Final integrated run | **42.57 s**, peak RSS **360,328 KiB (351.9 MiB)**, unchanged outputs |

The baseline-only cache run took 28.34 s. Before the last DP pruning, the integrated custom version took 44.99 s and 384,808 KiB peak RSS; the final pruning supplies useful margin below the requested 45 s local target.

### Per-instance results

The IDAT columns count complete zlib streams, including their wrappers. The PNG columns include all chunk and palette overhead. Every retained stream is custom; none lost to zlib on this practice set.

| ID | Theme | Round-1 IDAT | Custom IDAT | Saved bytes | Round-1 PNG | New PNG | New points |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| i001 | flat | 12,358 | 11,622 | 736 | 12,496 | 11,760 | 754.589 |
| i002 | rich | 51,795 | 48,881 | 2,914 | 51,852 | 48,938 | 740.820 |
| i003 | alpha | 106,470 | 99,722 | 6,748 | 106,527 | 99,779 | 716.797 |
| i004 | grey | 109,608 | 104,510 | 5,098 | 109,665 | 104,567 | 702.579 |
| i005 | flat | 16,423 | 15,782 | 641 | 16,552 | 15,911 | 765.141 |
| i006 | rich | 178,549 | 172,012 | 6,537 | 178,606 | 172,069 | 714.251 |
| i007 | alpha | 60,878 | 58,444 | 2,434 | 60,935 | 58,501 | 726.646 |
| i008 | grey | 24,840 | 23,374 | 1,466 | 24,897 | 23,431 | 750.616 |
| Total | | 560,921 | 534,347 | 26,574 | 561,530 | 534,956 | |

| Theme | Bytes saved | Mean instance-point improvement (of 1,000) | Contribution to total-score improvement |
| --- | ---: | ---: | ---: |
| flat | 1,377 | +29.554 | +7,388.535 |
| rich | 9,451 | +29.400 | +7,349.975 |
| alpha | 9,182 | +33.469 | +8,367.206 |
| grey | 6,564 | +33.604 | +8,401.114 |

The contribution column uses unrounded instance points; the official rounded aggregate improvement is 31,507.

### Verification and budget

- 160 compressor round-trip cases covered empty and short inputs, random bytes, repeated bytes/patterns, mixed data, 32 KiB distances, and 65,535/65,536 and 131,072/131,073-byte boundaries. Another 100 skewed frequency cases checked maximum Huffman lengths and exact Kraft sums.
- An injected clock tested interruption during refinement: the completed first pass was returned and inflated correctly. An early match-finding timeout returned no custom stream, leaving the baseline available.
- Both DP-pass candidates are inflated before selection. Separately extracted all eight final PNG IDAT streams and compared `inflateSync` output with the cached round-1 filtered inputs; every byte matched.
- Ran `node ../png-squeeze-01-run-20261127-kit/cli/makefun.mjs grade-local --kit ../png-squeeze-01-run-20261127-kit --bot . --driver process --worktree --save /tmp/png-r3-grade --json`. Result: all eight answered, passed, **733,930**, `l1.reproduced: true`. The final timed run's PNG hashes also matched the kit's action log for every image. Result SHA-256: `03aa1f09abfde7a968e40bab3e97634bb78d47c9f0781a9095eab43d6ab8dec7`.
- The final local run took 42.573 s, giving **17.427 s measured headroom** beneath 60 s. The requested elapsed-time guard stops custom work at 48 s globally, with a 6 s per-image cap, polling every 16,384 positions; this leaves approximately **12 s nominal emergency headroom**, less polling/emission overhead. The guard did not bind in the verified practice runs. The baseline is already on disk before custom work starts; timeout, a larger candidate, or an exception preserves it.

**Clock-rule conflict:** the kit's `competition.yaml` explicitly forbids reading the wall clock and requires identical replays. This implementation follows the user's explicit round-3 instruction to track elapsed time and fall back on a global budget. Fixed work bounds govern normal runs, and practice replay was identical, but the clock reads still conflict with that kit rule; if a guard binds differently on slower executions, outputs can differ. This must be resolved before any submission. Local testing used Node 24.22.1 with the process driver, not the grading container; the CLI also reported a harness Node-version mismatch.

No commit or submission was made. Only `main.ts` and this build log were changed in the entry; benchmark inputs, test harnesses, and grading artifacts stayed under `/tmp`.


## Round 4 — deterministic work budget and runtime margin

Retained the deterministic engine in `main.ts`: **726,630**, all eight instances passed, and **both independent kit grade-local invocations report `l1.reproduced: true`**. The final entry execution took **36.735 s**, peak RSS **376,288 KiB (367.5 MiB)**. This sacrifices 7,300 points versus round 3 to remove the disqualifying clock guard and buy runtime margin; it stays 1,630 points above the requested 725,000 minimum. The no-clock correction supersedes round 3's emergency timing guard and its conflict note above.

### Exact rule, read from both kit files

The following identical paragraph appears at `competition.yaml:51` and `RULES.txt:34`:

> Every entry is executed twice on the same set, and the two executions' outputs must match byte for byte; an entry whose executions differ is nondeterministic and unranked. So budget the wall by work, not by the clock: a search cut off by the clock answers differently from one execution to the next. The program must not read the wall clock, files outside /bot, /input, /output and /tmp, or the environment as a source of variation.

The runtime paragraph immediately before it specifies Node 22, 1 CPU, 512 MB and a 60-second whole-set wall budget. The kit was read only and was not modified.

### Changes and final deterministic bounds

- Removed the startup clock, global deadline, per-image deadlines, and clock polling in match finding and DP. No time-dependent exit or incomplete parse remains.
- Hash chains: **64 links per input position**, reduced from 96. History remains **32,768 bytes**, hash heads **65,536**, match length **3–258**, and at most **four candidate matches per position**. Each compared match is also bounded by 258 bytes. Matching visits at most `max(0, n - 2)` positions, where `n` is that image's filtered-byte count.
- DP: **one full pass for every image**; a second full pass **only when `n <= 1,048,576`**. Larger streams have zero second-pass positions. Thus total backward-DP positions are exactly `2*n` for small streams or `n` for large streams, with an overall bound of `2*n`. The practice grey/palette streams get two passes; the RGB/RGBA streams get one. There is no dependency on image ID, CPU speed, scheduling, available time, or another image's execution time.
- DP edges: at most **145 evaluated edges per position**, including duplicates: one literal plus four candidates times (33 fixed candidate lengths plus up to three match-end lengths). The original lengths 3–18, length-code range ends, and match ends are retained. Dominated equal-length candidates are still pruned. A full image therefore evaluates no more than `145 * (n + (n <= 1,048,576 ? n : 0))` edges.
- Blocks: **131,072-byte targets**, extended only to a greedy seed-token boundary, at most **131,329 bytes**. History remains available across blocks. Stored sub-blocks remain capped at **65,535 bytes**.
- Baseline CPU saving, with identical search: calculate the five adaptive residual rows once for both minsum and distinct-pair heuristics, and retain the winning filtered buffer instead of regenerating it. All colour models, filter candidates, zlib strategies, candidate order and strict tie handling remain unchanged. All eight baseline PNGs and winning filtered streams match the cached round-1 baseline byte for byte; another 360 cases compare the old and shared filter implementations across sample sizes and channel counts. This is reuse of the same calculation, not a new compression heuristic.
- Replaced locale-dependent candidate-ID comparison with explicit lexical comparison. Input directory enumeration is still sorted.
- Safety: finish, inflate-verify, and write every baseline before attempting custom work. Custom work only returns after complete stream emission and inflate/byte verification; only a strictly smaller stream is written. **Any custom exception propagates to the image-level catch and retains the baseline**, including an exception during second-pass emission after a successful first pass. The former inner catch that could retain the first custom pass on a later exception was removed. Equal/larger streams also retain the baseline. The checker and allowed PNG structures are unchanged; transparent RGB remains exact.

### Bound tuning and measured score cost

The custom-only timings below use cached exact baseline filtered bytes outside the repository. They exclude the baseline search and are directional comparisons, not full-entry timings. A prefix refinement cap refines only complete blocks fitting the cap. Scores use the kit's practice manifest and exact final PNG sizes; final selected results are additionally confirmed by the official CLI twice.

| Chain links | Second-pass scope | Custom-only time | Score | Difference from round 3 |
| ---: | --- | ---: | ---: | ---: |
| 48 | Full streams | 13.472 s | 726,910 | -7,020 |
| 32 | Full streams | 12.181 s | 721,799 | -12,131 |
| 48 | First 1 MiB per stream | 10.988 s | 723,765 | -10,165 |
| 64 | First 1 MiB per stream | 11.129 s | 727,272 | -6,658 |
| 64 | First 512 KiB per stream | 10.436 s | 723,954 | -9,976 |
| **64** | **Full if <=1 MiB; none otherwise** | **10.683 s** | **726,630** | **-7,300** |
| 56 | Full if <=1 MiB; none otherwise | 10.235 s | 725,238 | -8,692 |
| 64 | Same selected scope, short lengths reduced to 3–10 | 10.555 s | 726,479 | -7,451 |

Retained 64 links and the original DP edge set: the 56-link and reduced-edge trials lost score without sufficient extra measured speed. The selected configuration initially took **39.088 s**, peak **367,212 KiB**, using the original baseline computations. Sharing adaptive residual generation reduced it to **37.752 s**, peak **370,648 KiB**. Reusing the winning raw buffer gave the final **36.735 s**, peak **376,288 KiB (367.5 MiB)**. Its complete PNG bytes match the pre-reuse selected outputs exactly. Final measured local headroom beneath 60 seconds is **23.265 s**; RSS is about **32.5 MiB below 400 MiB**. This is measured local margin, not a guarantee about a different CPU or unseen inputs.

### Verification

Both required invocations used the read-only kit CLI, process driver, and the worktree:

```sh
node ../png-squeeze-01-run-20261127-kit/cli/makefun.mjs grade-local --kit ../png-squeeze-01-run-20261127-kit --bot . --driver process --worktree --save /tmp/png-r4/grade-1 --json
node ../png-squeeze-01-run-20261127-kit/cli/makefun.mjs grade-local --kit ../png-squeeze-01-run-20261127-kit --bot . --driver process --worktree --save /tmp/png-r4/grade-2 --json
```

| Grade invocation | Score | Answered | Passed | l1.reproduced |
| --- | ---: | ---: | --- | --- |
| 1 | 726,630 | 8/8 | true | true |
| 2 | 726,630 | 8/8 | true | true |

Each invocation includes its own live execution and replay. Their complete action logs are identical, and every PNG SHA-256 also matches the separately timed final entry run. Grade artifacts, stdout/stderr, timing records, cached-input benchmarks, and test scripts remain under `/tmp/png-r4`. The second CLI invocation took **81.005 s end to end**, including both executions, replay and checker overhead; that is not the single-entry runtime of 36.735 s.

Additional checks passed: 160 custom compressor round trips covering empty/short/random/skewed/repeated inputs, 32 KiB distances and stored/block boundaries; 100 length-limited Huffman Kraft/maximum-length checks; 1 MiB minus one/exact/plus one pass-count and inflate checks; injected second-pass exception propagation; actual final publication-loop baseline preservation on exceptions, equal sizes and larger sizes; and 360 original/shared filter equivalence cases. All eight baseline PNGs and filtered streams are unchanged. Every completed candidate is still inflate-verified before selection.

Final clock/timer grep, executed against the retained `main.ts`:

```text
$ grep -nE 'Date|performance|hrtime|uptime|setTimeout|setInterval' main.ts
```

**Output: empty (zero matches; grep exit status 1).** This broader check includes `Date.now`, `new Date()`, `performance.now` and `process.hrtime`; none remain. Final `main.ts` SHA-256: `eb4f37a38a48a1964a3b2add65da3185c8ee658ac4dbb42406031a057a8079f7`.

Local execution used **Node v24.22.1**, not a Node 22 grading container. The CLI also reports its server-harness Node-version mismatch; the competition's runtime contract remains Node 22. No grading-isolation or Node-22 performance claim is made.

### Final per-instance results

IDAT values include the zlib wrapper; PNG sizes include palette and chunk overhead. Every custom winner is complete, verified and strictly smaller than its baseline. Instance points are the official CLI values (out of 1,000).

| ID | Theme | Filtered bytes | Baseline IDAT | Final IDAT | Round-3 PNG | Round-4 PNG | Final points |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| i001 | flat | 922,320 | 12,358 | 11,670 | 11,760 | 11,808 | 752.227 |
| i002 | rich | 2,765,520 | 51,795 | 49,441 | 48,938 | 49,498 | 734.040 |
| i003 | alpha | 3,687,120 | 106,470 | 101,981 | 99,779 | 102,038 | 702.839 |
| i004 | grey | 922,320 | 109,608 | 105,015 | 104,567 | 105,072 | 699.533 |
| i005 | flat | 922,320 | 16,423 | 15,922 | 15,911 | 16,051 | 760.141 |
| i006 | rich | 2,765,520 | 178,549 | 175,460 | 172,069 | 175,517 | 701.845 |
| i007 | alpha | 3,687,120 | 60,878 | 59,341 | 58,501 | 59,398 | 717.344 |
| i008 | grey | 922,320 | 24,840 | 23,597 | 23,431 | 23,654 | 745.070 |
| Total | | 16,594,560 | 560,921 | 542,427 | 534,956 | 543,036 | |

Final PNGs save **18,494 bytes** versus the unchanged 561,530-byte baseline, at an 8,080-byte cost versus round 3. Only `main.ts` and `BUILDLOG.md` were edited in the entry for this round. **No commit and no submission were made.**

## Round 5 — entropy blocks and bounded extra refinement

Retained **735,251**, up **8,621 points** from the banked round-4 score of 726,630. Every practice image is strictly smaller than its round-4 output. Total PNG size is **536,471 bytes**, saving **6,565 bytes (1.21%)** versus round 4. The final single-entry execution took **38.127 s**, peak RSS **349,412 KiB (341.2 MiB)**, below the requested 40 s / 400 MiB limits. This improves the banked entry but remains below the reported approximately 803k prize range.

### Lever measurements and decisions

Cached-input measurements use all eight exact practice filtered streams. Times in this table are custom-engine work only, excluding the unchanged colour/filter/zlib baseline search; the retained configuration also has the full-entry measurement above and official grading below. Scores for ablations use the kit manifest's exact size formula, including PNG/palette/transparency overhead and a per-image banked floor.

| Lever / ablation | Score | Delta vs round 4 | Custom-only time | Decision |
| --- | ---: | ---: | ---: | --- |
| Custom-judge the top three distinct zlib-ranked colour/filter streams per image | 726,691 | +61 | 26.281 s | Reject: only 11 bytes saved (7 on i001, 4 on i005), at excessive runtime cost |
| Entropy reblocking, original two/one fixed-block passes | 730,573 | +3,943 | 9.940 s | Keep: every image improves; reuse existing matches and parses |
| Third fixed-block DP pass only for streams <=1 MiB, no adaptive output | 727,724 | +1,094 | 10.622 s | Keep, with final combined gain assessed separately below |
| 8 KiB entropy sampling plus third pass, without adaptive-block DP | 731,268 | +4,638 | 10.897 s | Retain the 16 KiB sampling grid instead, with bounded adaptive-block refinement |
| Entropy blocks + third pass + at most 512 KiB adaptive DP per stream | 732,047 | +5,417 | 9.545 s | Full-entry test: 37.175 s, 345.5 MiB RSS; widen deterministic allowance |
| Same, at most 1 MiB adaptive DP per stream | 734,745 | +8,115 | 9.985 s | Superseded by 2 MiB allowance |
| **Same, at most 2 MiB adaptive DP per stream** | **735,251** | **+8,621** | **10.573 s** | **Retain; full entry 38.127 s, 341.2 MiB RSS** |
| Final entropy + 2 MiB adaptive DP, third fixed-block pass disabled | 734,853 | +8,223 | 10.110 s | Ablation: third pass adds **398 points** in the final combination |
| Alternate 80-link / 512 KiB second-pass point | — | — | — | Not tried: only 1.873 s measured full-entry headroom remains. Preserving the banked per-image floor would require retaining/comparing the 64-link result as well |

The isolated third-pass and entropy gains overlap: the final attributable decomposition is **+8,223 from entropy layout/refinement, then +398 from the third pass = +8,621**. The match table, DP arrays and entropy model are reused; extracting the common block parser also changed V8 performance, so custom-only times are directional, not additive full-entry predictions. No image-ID-specific choice, precomputed practice answer, or external cache is used by the entry.

### Retained implementation and deterministic bounds

- The original colour models, filter candidate order, zlib strategies, strict ties and baseline bytes are unchanged. Complete baseline PNGs for every image are on disk before custom compression starts. The top-three custom-judged search is an experiment only, not present in the retained entry.
- Match finding remains **64 hash-chain links per position**, **32,768-byte history**, **65,536 hash heads**, maximum match length **258**, and at most **four match candidates per position**. The fixed-block targets remain **131,072 bytes**, advanced to a greedy seed-token boundary (at most 131,329 bytes).
- Entropy detection uses the greedy seed parse's **286 literal/length + 30 distance counts**. Prefix histograms are recorded at token boundaries at least **16,384 bytes** apart. A deterministic greedy split search retains at most **eight cuts**, each with more than **400 estimated bits** of entropy gain and **32,768 bytes minimum on each side**. Segment scores are cached after inspection. There are at most `floor(n / 16384) + 2` prefix histograms, at most 15 segment searches, and at most eight chosen splits; no unbounded convergence loop exists.
- Each completed fixed-block parse is emitted both with its fixed layout and with entropy cuts advanced to that parse's token boundaries. The adaptive layout has at most **nine blocks**, with minimum **32 KiB** blocks (except an entire stream shorter than that). Snapping can reject a cut; it never cuts a match. Huffman trees are recomputed for each emitted block and history is retained across blocks. The smaller complete stream is retained.
- Fixed-block DP performs **three passes when `n <= 1,048,576`**, otherwise **one**. It preserves the exact first/second-pass banked candidates before attempting new work. One additional adaptive-block pass scans complete blocks in stream order, visiting a block only when its full length fits the remaining **2,097,152-position allowance**. Larger blocks are skipped. Total DP-position bound is therefore **`3*n + min(n, 2097152)` for small streams**, or **`n + min(n, 2097152)` for larger streams**; the former simplifies to `4*n`. Each position retains the original bound of **145 candidate edges**, including duplicates. No work bound depends on an image ID or execution speed.
- At most **eight complete zlib candidates** are emitted/verified per small stream and **four** per large stream (fixed and adaptive layouts after each fixed pass, plus adaptive refinement and its snapped layout). Every emitted candidate is inflated and compared byte for byte before selection. Equal or larger candidates never replace a winner.
- Completed, verified strict improvements are now published immediately to that image. An exception in later optional emission/refinement retains the smallest complete answer already published, including the original banked candidate. No incomplete stream is published. The unchanged first/second fixed candidates are explicitly compared byte for byte with all eight banked round-4 IDATs in the external verification script.

### Final per-instance results

| ID | Round-4 PNG bytes | Round-5 PNG bytes | Saved bytes | Official points |
| --- | ---: | ---: | ---: | ---: |
| i001 | 11,808 | 11,582 | 226 | 763.348 |
| i002 | 49,498 | 48,648 | 850 | 744.331 |
| i003 | 102,038 | 101,213 | 825 | 707.936 |
| i004 | 105,072 | 103,846 | 1,226 | 706.928 |
| i005 | 16,051 | 15,820 | 231 | 768.390 |
| i006 | 175,517 | 173,879 | 1,638 | 707.739 |
| i007 | 59,398 | 58,150 | 1,248 | 730.286 |
| i008 | 23,654 | 23,333 | 321 | 753.053 |
| **Total** | **543,036** | **536,471** | **6,565** | |

### Verification

- Passed **160 compressor round trips**, including empty/short, random, repeated/skewed data, 32 KiB history and 65,535/65,536 and 131,072/131,073 boundaries; **100 length-limited Huffman/Kraft checks**; 1 MiB minus one/exact/plus one pass-count and inflate checks; and an injected optional-stage exception confirming that a previously verified callback result remains available.
- For all eight practice images: original banked fixed-pass IDAT is byte-identical; final IDAT inflates to the exact cached filtered bytes; decoding the final PNG yields exactly the supplied RGBA pixels, including transparent RGB; final size is strictly below its banked size.
- Both official grade commands use the read-only kit, process driver, and final worktree:

```sh
node ../png-squeeze-01-run-20261127-kit/cli/makefun.mjs grade-local --kit ../png-squeeze-01-run-20261127-kit --bot . --driver process --worktree --save /tmp/png-r5/grade-1 --json
node ../png-squeeze-01-run-20261127-kit/cli/makefun.mjs grade-local --kit ../png-squeeze-01-run-20261127-kit --bot . --driver process --worktree --save /tmp/png-r5/grade-2 --json
```

| Grade invocation | Score | Answered | Passed | l1.reproduced |
| --- | ---: | ---: | --- | --- |
| 1 | 735,251 | 8/8 | true | true |
| 2 | 735,251 | 8/8 | true | true |

Both complete action logs are byte-identical; their SHA-256 is `f40b436b5f798e29cbba3cc607417e1a66695d76b996d1fd07a5d47b093d94fe`. Every PNG SHA-256 and size also matches the separately timed final run. Each grade invocation includes its own live execution and replay, so these are four successful byte-identical entry executions in addition to the timed run. The reported 38.127 s is a single-entry runtime, not the duration of a whole grade invocation.

Final clock/timer audit against the retained entry:

```text
$ grep -nE 'Date|performance|hrtime|uptime|setTimeout|setInterval|clock_gettime|timeOrigin|Temporal' main.ts
```

**Output: empty; zero matches (grep exit status 1).** No clock API, timer-based cutoff, or nondeterministic work budget was introduced. Timing is performed only by external benchmark wrappers under `/tmp`, never by the entry.

Final `main.ts` SHA-256: `87a4086387d41aacd88eb166bc2adac6e3c05f38589df3b7221970022917cc80`.

Experiments, cached candidate streams, test scripts, timing records and grade artifacts remain outside the repository under `/tmp/png-r5`. The kit was read only and unchanged. Local testing used **Node v24.22.1**, not a Node 22 grading container; the CLI reports the same harness-version caveat as prior rounds. Only `main.ts` and `BUILDLOG.md` were changed in the entry. **No commit and no submission were made.**

## Round 6 — C/WASM engine port (recovered and verified by the orchestrator)

The C port of the round-5 engine was completed (forge/engine.c, 83,790-byte engine.wasm,
embedded base64 in engine-wasm.ts, 111,760 bytes; whole repo 173,509 bytes). The Codex
session died on a relay disconnect during its verification phase, before writing this
section; the orchestrator recovered the on-disk state and verified it directly:
grade-local twice, both **737,693** (i004 709.534, i005 785.316, others at round-5 sizes),
8/8 passed, l1.reproduced true both times, zero clock APIs in main.ts / engine-wasm.ts.
Gain vs round 5: +2,442. Submitted as v4.

## Round 7 — C/WASM tuning matrix (completed)

Retained **743,572**, **+5,879** versus submitted v4. Both independent official
invocations passed 8/8 with `l1.reproduced: true`; all PNG bytes match, and no image
exceeds v4. Final single-entry runtime **44.03 s**, peak RSS **332.8 MiB**.
Final whole entry **354,152 bytes including .git** (**192,617 tracked payload bytes**).
Chosen extra search: small 512 links / 4 passes / 400-bit split; large 64 links /
1 pass at the banked floor. Matrix: **36 configurations / 216 verified streams**.
No commit or submission was made. Detailed chronological notes follow.

This section was written before running any round-7 experiments and will be updated as
measurements land. Banked floor: commit `18b9b25`, **737,693**. No commit or submission
is authorized this round. Final acceptance requires two independent grade-local runs
above that score, both `l1.reproduced: true`, with no practice image larger than v4;
otherwise restore the banked implementation and document the result.

Constraints: deterministic input-size work bounds, no clocks in TS/C; single full run
<=45 s, peak RSS <=450 MiB, entry payload <=1,048,576 bytes. Deadline supplied by the
user: 2026-11-29 11:30 CST. The surrounding project notes use China Standard Time
(UTC+8), so use the earlier interpretation, **03:30 UTC**, for the working deadline.
Benchmark scripts, caches and detailed results
will stay outside the entry under `/tmp/png-r7` or the existing sibling forge.

Planned measurements: chain links 128/256/512; DP passes 2/4/8/15 (a smaller large-stream
subset if runtime excludes deeper settings); entropy thresholds around 400 bits;
per-row adaptive filter judged by verified C output; Zopfli only for <=512 KiB streams
and only if measured gains, runtime and entry size justify it. Keep the v4 floor during
all candidate selection. No round-7 score or final configuration has yet been verified.

### Initial inspection and reproducible harness

- Adaptive filtering **already exists** in `makeFiltered`: each row minimizes signed
  residual magnitude + 16 times distinct adjacent byte pairs. It is materialized for
  the winning colour form, but v4 judges it with a literal-only C configuration
  (`chain=0`), so actual match-finding/deeper DP still needs measurement.
- The previous `/tmp` benchmark caches and system WASM toolchain did not survive the
  session recovery. Recreated exact baseline/adaptive filtered buffers from the
  unchanged v4 source; reinstalled clang-18, lld-18, wasi-libc and external `time`.
- Saved banked main/embedded engine/C source under `/tmp/png-r7/bank`. The C threshold
  argument now accepts an explicit entropy-gain threshold; legacy `1` still means
  400 bits. This permits matrix experiments without changing the v4 ABI/behaviour.
- The benchmark inflates and byte-compares **every measured C stream**, writes each
  result immediately to its own JSON and zlib artifact, and computes scores using the
  read-only practice manifest and a per-image banked floor. External timing stays in
  the benchmark, never the entry. Matrix is 128/256/512 links x 2/4/8/15 passes x
  200/400/800 bits for small; all depths at 400 and 2/4 at other thresholds for large.

### First measured results

- Recreated v4 outputs: PNG sizes i001 11,582; i002 48,648; i003 101,213;
  i004 103,414; i005 15,346; i006 173,879; i007 58,150; i008 23,333.
- First matrix point (128 links, 2 fixed passes, 400-bit split gain, 128 KiB
  fixed blocks, 2 MiB adaptive budget): verified all eight streams, 11.625 s C work,
  score **740,260** with v4 floor. Saves 1,713/2,097/232 bytes on i003/i006/i007;
  remaining images retain v4. This is a cached-stream benchmark, not a full-entry grade.
- Zopfli eligibility: all eight baseline and adaptive filtered streams are 922,320,
  2,765,520 or 3,687,120 bytes. **Zero streams <=524,288 bytes**, so skip garnish.
  The 213,411-byte WASM would add roughly 284,548 base64 bytes; both engines would
  actually fit the current entry-size budget, but there is no eligible practice
  stream on which to verify a gain. No Zopfli bytes are added to the entry.

### Depth sweep, early checkpoints (400-bit threshold)

At 128 links, full eight-stream cached C work measured:

| Fixed passes | Floor-protected score | C seconds | Observations |
| ---: | ---: | ---: | --- |
| 2 | 740,260 | 11.625 | First verified improvement |
| 4 | 742,283 | 15.470 | i001/i008 also improve |
| 8 | 745,426 | 24.162 | Large class 17.436 s; small class 6.726 s |

These timings exclude baseline search and floor work. The eight-pass point is not
accepted as a final runtime configuration; complete-entry timing will decide that.
A separate queued check will measure a C translation of the banked TS floor and
compare its exact streams, followed by isolated baseline/TS profiling and adaptive
filter experiments. The matrix continues; no entry engine bytes have changed yet.

### Additional checkpoints and runtime investigation

- 256 links / 2 passes / 400 bits: **742,154**, 13.595 s cached C work.
- 256 links / 4 passes / 400 bits: **744,623**, 17.583 s cached C work.
- 256 links / 8 passes / 400 bits: **747,459**, 28.412 s cached C work;
  all eight individual C PNGs beat their v4 sizes. This remains experimental because
  full-entry runtime includes baseline and floor work.
- 128 links / 15 passes reaches **751,411** but takes 42.527 s for C alone; reject
  that whole-set depth under the 45 s full-run cap. The small/large class measurements
  are retained separately for selecting a feasible combination.
- Probed exact duplicate filtered buffers across the original baseline choices:
  none across 12/6/6/18/12/6/6/18 candidates per image. No duplicate-based baseline
  shortcut is available. The baseline encoder is unchanged.
- Some exploratory C timings overlap a short filter probe or CPU profiling process;
  they are directional. Final acceptance will use an isolated external full-run
  runtime/RSS measurement and the two official replay checks.

### C runtime optimization experiment

The original C Huffman builder sorts its full live-node queue on every merge. A
candidate replaces that with a binary min-heap using the **same frequency/minimum-
symbol order**. This changes work only, not the requested search. A deterministic
180-case comparison (literal, distance and code-length alphabets; sparse, random and
skewed counts) produced identical old/heap Huffman trees. Three complete practice
configurations are now being compressed with the heap build and compared to the
original engine's saved SHA-256 streams. The original matrix keeps its already
instantiated module, so its results remain comparable in compression bytes.

### Matrix progress and compiler experiment

The 400-bit sweep is complete: same-depth whole-set scores at 512 links are
745,905 (2 passes), 748,484 (4), 751,305 (8), and 756,962 (15). The 15-pass
large class is far above the available full-entry allowance and will not be retained.
The 200/800-bit sweeps are now running for all four small-stream depths and 2/4
large-stream passes. Individual result files preserve every tested configuration.

Heap C output matched all 24 old practice zlib SHA-256 streams across 128/2,
256/4 and 512/4, in addition to the Huffman tests. This optimization alone is too
small to justify a deep full-set configuration. A separate `-O3 -msimd128` build is
being tested with the same ABI and output checks. The isolated CPU profile measured
28.274 s baseline search and 11.544 s TS floor work; further stage profiling will
show where full-run margin can be recovered. No compression/selection shortcut
has been applied to the baseline.

### Port discrepancy discovered; corrected matrix is authoritative

The C-floor comparison exposed a pre-existing round-6 port bug. TS tests length-code
range ends `34,42,50,58,66,82,98,114,130,257`; C instead used several interior lengths
(`38,46,54,70,86,102,134`) and omitted those ends. At 64 links and nominally matching
passes, C therefore did **not** reproduce the TS floor (e.g. i001 11,509 vs 11,444
IDAT bytes). This invalidates the assumption that only tuning separated the engines.

Corrected the normal C length table to exactly mirror TS's 33 bounded lengths.
Preserved the old 30-entry table behind exported `ce_set_legacy_edges`, specifically
for reproducing v4's additional C candidates. The corrected C floor is being checked
against all eight cached TS streams before changing the entry. The final C build
uses the equivalent heap Huffman builder and `-O3 -msimd128` (supported by Node 22).

Stopped the legacy-table matrix after 21 completed configurations; these results
remain saved as `matrix-*.json`, with 400-bit sweep complete and part of 200-bit sweep.
They are historical diagnostics, **not final tuning choices**. Started an authoritative
corrected-table matrix: 128/256/512 links x 2/4/8/15 small passes x 200/400/800 bits;
large class gets the requested smaller 2/4-pass sweep at every threshold. Every case
is still inflated and byte-compared, and written immediately under `/tmp/png-r7`.

A second pre-existing port bug emerged in the same floor check: C's entropy segment
replacement removed one segment, inserted two, but increased the count by only one
after the removal. The active count stayed at one, silently discarding the right
segment from further split searches. Corrected mode now replaces one with two and
retains both; compatibility mode `ce_set_legacy_mode(1)` preserves **both** old bugs
for v4's banked C probes. The first corrected-table-only cases were archived under
`partial-tuned`; the authoritative matrix is restarted after this entropy fix.

This investigation is necessary to preserve the banked TS floor while moving its
work into C, rather than assuming nominally matching settings reproduce it. The
entry remains unchanged until all eight exact floor comparisons succeed.

### Banked floor now verified exactly

After both port fixes, **all eight 64-link C floor streams are byte-identical to
TS**, including every byte of each zlib wrapper, deflate stream and checksum.
Combined C floor time was 7.585 s (isolated), versus 11.544 s measured TS CPU work.
The old 256-link/1-pass small-stream probes also reproduce their banked C sizes
under compatibility mode. Moving floor work into C is therefore now justified;
the entry's baseline colour/filter/zlib candidate order remains unchanged.

Added an optional C adaptive checkpoint: at small pass 3 / large pass 1, emit and
retain the banked adaptive candidate using copied parse arrays; further fixed passes
continue on the untouched original parse, reusing the existing matches. It preserves
the floor without a second match search. Extra experiments at 64 links (small
4/8/15, large 2/4) measure this option against the requested 128/256/512 matrix.
This adds a possible configuration; it does not replace the requested sweep.

Stage profiling attributes roughly 23.78 s of the 28 s baseline to zlib itself;
filter construction is roughly 2.54 s. No speculative baseline pruning is retained.

### Adaptive filter judged by real C output

The existing per-row hybrid candidate was compressed with corrected C, not ranked
by zlib. At 128 links / 2 passes / 400 bits, its IDAT sizes versus the same C
configuration on the baseline-selected stream are:

| ID | Main-stream C bytes | Adaptive C bytes | Adaptive difference |
| --- | ---: | ---: | ---: |
| i001 | 11,390 | 12,980 | +1,590 |
| i002 | 48,062 | 54,278 | +6,216 |
| i003 | 98,799 | 100,596 | +1,797 |
| i004 | 103,279 | 108,979 | +5,700 |
| i005 | 15,522 | 17,302 | +1,780 |
| i006 | 169,767 | 171,065 | +1,298 |
| i007 | 57,370 | 73,065 | +15,695 |
| i008 | 23,006 | 25,994 | +2,988 |

All 20 adaptive candidates round-trip, including: small 256/4 and 512/4,
large 256/2. None beats the measured main-stream winner. Reject extra adaptive
match/DP search; retain v4's cheap literal-only adaptive probe for compatibility.
The actual comparison is against complete PNGs with identical form overhead.

### Candidate entry integration (not yet accepted)

Replaced the runtime TS floor with its byte-identical corrected C implementation;
kept the original baseline search, colour forms, filter order and zlib strategies.
The old C small-stream probe runs in explicit v4 compatibility mode. Every floor
probe is inflated before publishing; every image's complete banked path finishes
before optional tuning begins. Removed the unused TS deflate implementation.

First full-run candidate: extra small-stream 512 links / 2 passes / 400-bit split,
large streams retain 64-link / 1-pass floor. This is a conservative runtime trial;
final settings still depend on the completed matrix and isolated measurements.
Also testing alternate entropy-layout emission on the already computed floor parse
(200/800/1600 bits) with no new match search or DP, to measure cheap large-stream gains.

### First isolated full run: runtime rejection

512-link / 2-pass / 400-bit extra search on small streams, with large streams at
the banked floor: **47.64 s**, peak RSS **310,604 KiB (303.3 MiB)**. Complete PNGs
beat v4 per image, but this configuration is **not accepted** because it exceeds
45 seconds. Background matrix work was SIGSTOPed for this measurement, then resumed.

Identified an exact baseline optimization missed by the earlier within-form probe:
greyscale palette forms with luminance and RGB ordering are identical **across
forms**. The encoder now skips a later form only when colour type, byte width,
all sample bytes, palette bytes and transparency bytes exactly equal an earlier
form. Such a candidate cannot win a strict tie. This preserves all distinct
candidates and can avoid several expensive zlib calls; byte-equivalence is being
checked against all eight original baseline and adaptive buffers before timing.

Baseline de-duplication passed all eight exact original filtered/adaptive buffer
and zlib-size comparisons. Further exact reuse shares filtered buffers and all
three strategy results across forms with the same byte width and sample bytes,
even when their PNG headers/palette overhead differ. Every distinct PNG form still
receives its own size comparison in original order. This targets the grey identity
palette/grey overlap as well as identical palette orderings. A second isolated
full run will compare every final PNG byte with candidate 1, then measure time/RSS.

Cheap alternate layout probes at 200/800/1600 bits produced no small-stream gain;
800 saved only 2 bytes on i006, others unchanged. Reject this extra emission work
unless final runtime has ample margin. It is currently disabled in the entry.

### Runtime saving verified; feasible candidate established

Candidate 2 retains 512-link / 2-pass / 400-bit small tuning and the large floor.
All eight PNGs are **byte-identical** to candidate 1: official checker **742,929**,
533,295 PNG bytes total, every image <=v4. Isolated full run: **43.54 s**, peak RSS
**338,440 KiB (330.5 MiB)**. Exact baseline reuse saves **4.10 s** versus 47.64 s.
This is now a feasible candidate, pending the required final official replays.

Candidate 3 raises small-stream refinement to 4 passes to test the remaining
1.46-second margin; any runtime over 45 seconds rejects it. Matrix timings that
straddle a SIGSTOP are excluded as wall-time estimates; their external CPU counters
and compression bytes remain valid. Final selection always uses isolated full runs.

### Four-pass full-run candidate

Candidate 3 (small 512/4/400, large banked floor) passed the standalone kit checker:
**743,572**, 532,837 total PNG bytes, all eight images <=v4. Isolated full run:
**44.03 s**, peak RSS **340,764 KiB (332.8 MiB)**. The extra two passes save 458
bytes and add 643 points relative to candidate 2. This is the current feasible
winner. Testing 8 passes once at full-entry scale before settling the final depth.

### Completed corrected-engine tuning matrix

All **36 configurations / 216 individual streams** round-trip. Each cell below is
score-point gain against the v4 per-image floor for that class (its contribution
to the full eight-image score), not a claim of feasible full-entry runtime. CPU
seconds are external compressor-only measurements at 400 bits; interrupted wall
timings are not used. Exact sizes, hashes and timings for every case are in
`/tmp/png-r7/results/tuned-*.json` and `/tmp/png-r7/tuned.jsonl`.


Small streams:

| Links | Passes | 200-bit gain | 400-bit gain | 800-bit gain | C CPU s, 400 bits |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 128 | 2 | 1,092 | 1,230 | 911 | 3.391 |
| 128 | 4 | 1,652 | 1,775 | 1,412 | 4.000 |
| 128 | 8 | 1,984 | 2,125 | 1,788 | 6.066 |
| 128 | 15 | 2,263 | 2,395 | 2,032 | 9.685 |
| 256 | 2 | 2,156 | 2,488 | 1,930 | 4.069 |
| 256 | 4 | 2,772 | 3,091 | 2,452 | 4.996 |
| 256 | 8 | 3,131 | 3,427 | 2,791 | 6.972 |
| 256 | 15 | 3,454 | 3,773 | 3,096 | 10.572 |
| 512 | 2 | 4,860 | 5,236 | 4,688 | 6.317 |
| 512 | 4 | 5,530 | 5,879 | 5,215 | 7.287 |
| 512 | 8 | 5,842 | 6,216 | 5,520 | 9.508 |
| 512 | 15 | 6,060 | 6,463 | 5,791 | 13.247 |

Large streams:

| Links | Passes | 200-bit gain | 400-bit gain | 800-bit gain | C CPU s, 400 bits |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 128 | 2 | 5,382 | 5,382 | 5,208 | 7.795 |
| 128 | 4 | 7,024 | 7,024 | 6,872 | 10.499 |
| 256 | 2 | 6,654 | 6,654 | 6,469 | 9.552 |
| 256 | 4 | 8,270 | 8,270 | 8,100 | 12.545 |
| 512 | 2 | 7,606 | 7,606 | 7,445 | 13.160 |
| 512 | 4 | 9,163 | 9,163 | 8,983 | 16.609 |

400 bits gives the strongest tested threshold at the highest scoring chain/depth
for both classes. Large 8/15-pass settings were already excluded by the legacy
400-bit runtime sweep (17–55 s for the large C class alone); the corrected large
class therefore uses the requested smaller 2/4-pass matrix. Selecting the retained
combination includes the full cost of preserving v4, rather than assuming the
cached-stream timings are the whole entry.

### Eight-pass runtime rejection; final depth refinement

Candidate 4 (small 512/8/400) is exact and scores **743,909**, 532,474 total PNG
bytes, but takes **45.90 s** (339,472 KiB peak RSS). Reject it under the 45 s cap.
The requested matrix is complete. Testing intermediate 6-pass depth against the
4-pass feasible winner; only a separately measured <=45 s configuration is eligible.
A two-case ablation measures corrected 256/1 and 512/1 so the final log can separate
port corrections, chain depth and DP refinement gains instead of attributing all
the improvement to one lever.

Candidate 5 (6 passes) scores **743,838**, 532,578 PNG bytes, but isolated runtime
is **45.06 s** (353,608 KiB RSS). Reject it; the cap is not rounded upward.
Testing 5 passes once; if it fails, retain the already verified 4-pass setting.

### Implementation frozen for final verification

Candidate 6 (5 passes) scores 743,755 / 532,679 PNG bytes, but measured **45.32 s**
(337,216 KiB RSS); reject it as well. Restored candidate 3 exactly: **512 links /
4 fixed DP passes / 400-bit gain for small**, **64 links / 1 fixed pass / 400-bit
gain for large**, 128 KiB fixed-block targets, 2 MiB adaptive-block allowance.
Retain exact floor probes: corrected 64/3 for small and 64/1 for large; legacy
256/1 small C; literal-only large main/adaptive probes. No extra alternate-layout
or matched adaptive-filter work is enabled. Implementation is frozen for the
required two independent grade-local invocations.

### Frozen configuration, bounds and per-lever attribution

Small streams (<=1 MiB) compare the v4 floor with **512 links / 4 fixed DP passes**.
Large streams (>1 MiB) retain the **64-link / 1-pass** floor; preserving the banked
path plus any requested >=128-link large probe exceeds the available full-run
allowance. The cheaper reused-match 64-link large 2-pass option also costs about
2.7 extra CPU seconds, more than the 0.97 s remaining after small 512/4. Four-pass
small refinement is the strongest complete configuration verified under 45 s;
5, 6 and 8 passes all failed that cap. Threshold is **400 bits**, fixed targets
131,072 bytes, entropy sampling 16,384 bytes, min segment 32,768 bytes, <=8 cuts,
and adaptive refinement allowance 2,097,152 positions.

The banked C probes remain in explicit compatibility mode. Every selected zlib
stream is complete and inflated/byte-compared before publication. Later optional
failures retain the published floor. Deterministic DP-position bounds per image:
small <=11*n (floor 3+1 fixed passes, selected 4, three adaptive passes); large
<=n+min(n,2097152). Hash-chain bounds are <=832*n small and <=64*n large across
all matched probes. The normal graph has <=145 edges/position; legacy <=133.
Literal-only compatibility probes add bounded linear emission, no match search.
No time budget, random source, image-ID lookup, external cache or saved practice
answer is used by the entry.

Cached ablations use the exact manifest formula and per-image v4 floor. The
following rounded stepwise deltas sum to the final official-score expectation;
only the final configuration is subjected to both official grading invocations.

| Lever | Score after lever | Increment |
| --- | ---: | ---: |
| Banked v4 | 737,693 | — |
| Correct both C port bugs, same small 256-link / 1-pass probe | 739,309 | +1,616 |
| Increase small chain from 256 to 512, still 1 pass | 742,032 | +2,723 |
| Increase small fixed DP passes from 1 to 4 | 743,572 | +1,540 |
| Split threshold selection (retain 400) | 743,572 | 0 |
| Extra matched adaptive-filter candidate (rejected) | 743,572 | 0 |
| Zopfli (no eligible <=512 KiB practice streams) | 743,572 | 0 |

Moving the exact TS floor into C, heap Huffman construction, and exact baseline
reuse change runtime rather than compression score. Same-output full-run baseline
reuse measured 47.64 ->43.54 s at the 2-pass point. The final four-pass measurement
is 44.03 s, peak 340,764 KiB (332.8 MiB), using local Node v24.22.1. This is a
single-entry measurement, not the wall time of a grading invocation with replay.

### Final per-image results (confirmed by both official replays)

| ID | v4 PNG bytes | Selected PNG bytes | Saved bytes | Points |
| --- | ---: | ---: | ---: | ---: |
| i001 | 11,582 | 11,464 | 118 | 769.155 |
| i002 | 48,648 | 48,648 | 0 | 744.331 |
| i003 | 101,213 | 101,213 | 0 | 707.936 |
| i004 | 103,414 | 101,899 | 1,515 | 718.673 |
| i005 | 15,346 | 14,898 | 448 | 801.314 |
| i006 | 173,879 | 173,879 | 0 | 707.739 |
| i007 | 58,150 | 58,150 | 0 | 730.286 |
| i008 | 23,333 | 22,686 | 647 | 769.143 |
| **Total** | **535,565** | **532,837** | **2,728** | |

### Official verification, first invocation

`grade-local --driver process --worktree --save /tmp/png-r7/grade-1 --json`:
**743,572**, answered **8/8**, passed **true**, **l1.reproduced: true**.
Action-log SHA-256: `0bf0ed355ae759907212084dbccb9fb289179f3181ab01f3ebbeab140e6f5c80`.
The second independent invocation follows with the same frozen implementation.

### Final official replay verification and artifact audit

Both independent invocations used the read-only kit, process driver and worktree:

```sh
node ../png-squeeze-01-run-20261127-kit/cli/makefun.mjs grade-local --kit ../png-squeeze-01-run-20261127-kit --bot . --driver process --worktree --save /tmp/png-r7/grade-1 --json
node ../png-squeeze-01-run-20261127-kit/cli/makefun.mjs grade-local --kit ../png-squeeze-01-run-20261127-kit --bot . --driver process --worktree --save /tmp/png-r7/grade-2 --json
```

| Grade invocation | Score | Answered | Passed | l1.reproduced |
| --- | ---: | ---: | --- | --- |
| 1 | 743,572 | 8/8 | true | true |
| 2 | 743,572 | 8/8 | true | true |

The two complete action logs are byte-identical. All eight sizes and SHA-256 hashes
also match the separately timed four-pass output, and each size is <=v4. Each
invocation contains its own live execution and replay: four byte-identical full
entry executions, plus the standalone timed run. Only documentation changed between
these two invocations; implementation files stayed frozen.

Shared action-log SHA-256: `0bf0ed355ae759907212084dbccb9fb289179f3181ab01f3ebbeab140e6f5c80`.

Final no-clock grep over `main.ts`, `engine-wasm.ts`, and `forge/engine.c` returned
zero matches for `Date|performance|hrtime|uptime|setTimeout|setInterval|clock_gettime|
clock_time_get|timeOrigin|Temporal`. The WASM module has **zero imports**, so it
cannot call host clock, random, environment or filesystem APIs. External benchmark
wrappers alone measure time. Local runtime used Node v24.22.1; the CLI reports a
server harness version mismatch. No server/container timing claim is made.

Final byte sizes: WASM **87,718**, embedded TS **117,000**; tracked entry payload
**192,617**, whole entry **354,152 including .git**, both below 1,048,576. Detailed
benchmarks, raw streams and grade artifacts stay under `/tmp/png-r7`; C source and
rebuild script stay in the sibling `forge/engine.c` and `forge/build-engine.sh`.
The working two-stage rebuild uses clang-18 `--target=wasm32-wasi -O3 -msimd128`,
then wasm-ld-18 with the WASI reactor CRT, libc/libm and explicit ABI exports;
the script is the exact recipe for the embedded module.

Final hashes:

- main.ts: `6ad779e7d8112361414807bfb2ee1fcf5cd8097720aa097b8bfbd2b7c7478d42`
- engine-wasm.ts: `993ce87d3cfee37ef15148a28d251b108ed4ce2c8aecb6c7fc399395590a20e4`
- forge/engine.c: `4944cd7c4623496b07178d30956b51afd908a85bfd5705d59382af2ca82b3f45`

`git diff --check` passed. Git HEAD remains `18b9b25`; only main.ts, engine-wasm.ts
and BUILDLOG.md changed inside the entry. **No commit and no submission were made.**

## Round 8 — diagnose and attack the frozen large streams (completed)

Retained **757,584** (**+14,012 versus v5**), all eight images <=v5. Both official
invocations are identical and reproduced. Runtime **44.25 s**, peak **340.6 MiB**.
No commit or submission made; v5 remains the banked/counting submission.

Starting bank: v5, commit `9ed8ebb5`, official score **743,572**; i003/i006/i007
have stayed at 101,213 / 173,879 / 58,150 PNG bytes since round 5. No commit or
submission is authorized this round. Hard stop: 2026-11-29 11:30 CST (03:30 UTC), using the project's
China Standard Time convention recorded in rounds 6–7.

Work order: inspect actual winning filtered streams, PNG colour/filter choices,
Deflate block structure and per-stage configuration before tuning. Separate
match-search starvation from entropy/block-layout and filter limitations. Record
per-instance evidence and a matrix of score/size/runtime trades. Preserve the
complete v5 per-image floor; accept only a deterministic, zero-import-WASM entry
with local single-run runtime <=45 s, RSS <=450 MiB and repo <=1,048,576 bytes.
Final acceptance requires two identical grade-local results above 743,572 with
`l1.reproduced: true`; otherwise restore v5 implementation with git checkout.
All experimental data and wrappers remain outside the entry under `/tmp/png-r8`.

### Actual-stream diagnosis (before round-8 tuning)

All three output IDAT streams exactly equal their saved banked TS/C 64-link,
one-pass streams; all have nine dynamic Deflate blocks (eight entropy cuts).
The raw baseline-selected streams also exactly equal the cache used in round 7.

| Instance | Colour/filter evidence | Dominant block (raw byte interval) | Compressed bytes | Why frozen |
| --- | --- | --- | ---: | --- |
| i003 | RGBA; filters 0/1/2/3/4 = 46/11/436/15/212 rows | 1,584,576–2,721,184 | 76,624 | >1 MiB class never gets optional 512/4 search; adaptive prefix budget skips this block |
| i006 | RGB; filters 0/1/2/4 = 18/1/290/411 rows | 1,005,853–2,305,694 | 120,591 | same class starvation; adaptive prefix budget skips its 1.30 MiB central block |
| i007 | RGBA; all 720 rows use filter 0 | 1,451,063–3,412,897 | 39,242 | same class starvation; adaptive prefix budget skips its 1.96 MiB central block |

The 2,097,152-position adaptive allowance is consumed from left to right, skipping
any block that does not fit the remaining allowance. In all three, earlier cheap
blocks consume enough to exclude the central block that dominates compressed
size. Dynamic headers total only 833 / 880 / 683 bytes respectively; this is not
primarily header overhead. Match tokens dominate (53,168 / 85,016 / 32,689), with
strong distance-1, pixel-width and scanline-width recurrence. Existing corrected
round-7 deeper-search results on these **same** raw streams already demonstrate
headroom without changing filters. The mixed-filter versus filter-0 distinction
is recorded; it is not evidence for changing a filter blindly.

Small-class audit: all four 512/4 winners beat both the 64/3 and legacy-256/1
probes. Removing those losing probes has zero observed v5 score/byte cost and
should release their match searches and DP work. Next measure this ablation in a
full isolated run, then compare large-depth and adaptive-allocation changes.

### Zero-cost small-class runtime ablation

Removed the 64/3, legacy-256/1 and literal-only adaptive probes for <=1 MiB
streams, retaining their already stronger 512/4 candidate. Isolated full run:
**37.40 s**, **321,640 KiB RSS (314.1 MiB)**. All eight final PNGs are
**byte-identical to v5**, score **743,572**. Relative to v5's recorded 44.03 s,
this recovers **6.63 s with zero score and zero per-image byte cost**. This is an
observed eight-image ablation, not a claim that deeper search dominates on every
possible unseen input. Baseline colour/filter/zlib candidates remain unchanged.

Now measuring same-match-table two/three-pass large refinement with the original
one-pass adaptive floor retained at a checkpoint; separately measuring an extra
128/2 search and adaptive block priority by raw span, estimated compressed bits,
and bits per raw byte. Priority modes preserve the complete original floor before
spending the new bounded allowance. All candidate streams are inflated and byte-
compared; timings below are external and never enter the entry's decisions.

### First large-stream matrix and root-cause ablations

Cached-stream scores below use the exact manifest formula plus unchanged v5
small-image bytes. They are predictions until complete-entry verification.
`floor=1` retains the original 64/1 fixed + prefix-adaptive candidate before
refinement; subsequent adaptive priority uses the same matches, a separate parse,
and a fixed 2 MiB allowance. Every tested stream round-trips.

| Large-stream change | Predicted full score | Large C CPU s | Meaning |
| --- | ---: | ---: | --- |
| v5 64/1 prefix order | 743,572 | 4.96 | Original floor (first-call JIT included) |
| 64/2, original prefix order, floor checkpoint | 746,165 | 6.81 | Extra fixed pass alone |
| 64/2, largest raw spans first | 747,854 | 6.95 | Central adaptive work helps |
| 64/2, estimated compressed bits first | 747,907 | 6.94 | Better than span or density priority |
| 64/2, bits/raw-byte priority | 747,665 | 6.94 | Density alone neglects broad useful regions |
| 64/3, compressed-bit priority | 748,793 | 9.07 | More fixed DP |
| 64/4, compressed-bit priority | 749,574 | 9.81 | Feasible-looking integrated candidate |
| 64/5, compressed-bit priority | 750,366 | 11.81 | Needs isolated runtime check |
| Additional 128/2, original order | 748,954 | 7.34 extra | Separate match search, plus original floor |
| Additional 128/2, compressed-bit priority | 750,095 | 7.57 extra | Chain helps i007 more than extra 64-link DP |
| Additional 128/3, compressed-bit priority | 750,911 | 8.99 extra | Likely exceeds available margin |

The 64/5 wall measurement overlapped a native diagnostic and is excluded; its
process CPU measurement is retained. Only isolated full-entry runs decide the
45-second cap. Removing small 512/4's final adaptive pass was also measured and
**rejected**: it worsens every small image (139/499/152/75 bytes), so no further
small-class quality is traded away.

A native trace extended the entropy search beyond its eight-cut cap. i003's ninth
cut has 884 estimated gain bits and unlocks a tenth with 2,517 bits; i006's twelfth
cut unlocks a thirteenth with 2,307 bits, and its sixteenth unlocks another 1,853.
i007 has only two further >400-bit cuts. This confirms a secondary block-cap
limitation for i003/i006. Testing 16/24/32 final cuts computed from the refined
parse; original eight-cut one-pass floor remains protected. Detailed raw stream
analysis, cuts, matrix JSON and verified zlib artifacts live in `/tmp/png-r8`.

### Extended-cut experiment: secondary effect, not the main fix

16/24/32-cut final layouts all round-trip and protect the original floor. They
produce only small gains at one pass and lose overall to eight cuts with three
passes: predicted scores 748,641 / 748,568 / 748,568 versus **748,793** for eight
cuts. More headers and changed model boundaries consume the theoretical entropy
savings. Do not retain an expanded cut cap merely because its estimated gain is
positive. Eight cuts remains the leading layout.

The next targeted ablation repeats DP only on the selected expensive adaptive
blocks (each pass <=2 MiB) instead of repeatedly reparsing every fixed block.
This directly tests whether the skipped central regions, rather than the whole
large stream, should receive the recovered budget. The original prefix floor
checkpoint always uses exactly one pass and remains untouched.

### Full candidate 1: runtime rejection

Mixed-filter large streams: 64 links, one fixed pass, original prefix-adaptive
floor checkpoint, then seven compressed-bit-priority adaptive passes (<=2 MiB
positions each). Unfiltered large streams: original 64/1 floor plus a separate
128/2 priority probe. Input-derived filter choice selects the branch; no image-ID
lookup is used. Official standalone pixel checker: **753,974**, **515,913 PNG
bytes**, all eight <=v5. i003/i006/i007 become 96,676 / 162,914 / 57,296 bytes.

Isolated single-entry runtime **46.44 s**, peak **331,756 KiB (324.0 MiB)**.
**Rejected**, despite the score gain, because runtime exceeds 45 s. This eliminates
the independent deeper-chain probe from the leading full-entry configuration.

A cheaper branch reuses 64-link matches for every large stream: unfiltered
streams get two fixed passes plus one prioritized adaptive pass; mixed-filter
streams get one fixed pass plus repeated prioritized adaptive passes. Both retain
the exact original one-pass/prefix-adaptive floor at a cloned checkpoint. The
expanded-cut and span/density-priority experimental code has been removed; only
the retained compressed-bit priority and bounded repeat count remain in C.

### First feasible full candidate

Candidate 2 uses 64-link matches for all large streams. Unfiltered large streams
get two fixed passes + one compressed-bit-priority adaptive pass. Mixed-filter
large streams get one fixed pass + **nine** prioritized adaptive passes. Every
adaptive pass is bounded by 2 MiB positions; both branches retain the exact v5
prefix-adaptive checkpoint. Small streams retain only their winning 512/4 path.

Standalone official checker: **755,855**, **510,540 PNG bytes**, all eight <=v5.
Isolated runtime **42.95 s**, peak **357,408 KiB (349.0 MiB)**. i003/i006/i007:
**95,564 / 157,718 / 57,757 bytes**, saving **5,649 / 16,161 / 393** versus v5.
The four small PNGs remain byte-identical to v5. This establishes a feasible
fallback before any final depth trial; official replay acceptance is still pending.

An exact speed experiment now caches a block's immediately prior input token
frequencies within the same compression. With unchanged block boundaries and
matches, identical frequencies give the same cost model and exactly the same DP
result; redoing that DP cannot change the parse. No cache crosses a compression
call or depends on image IDs. The baseline encoder is unchanged. Full-run PNG
hash equality, not merely sizes, will determine whether this speed change is kept.

### Exact convergence-cache ablation

Candidate 3 with local model-equality caching is **byte-identical on all eight
complete PNGs** to uncached candidate 2. Runtime **43.03 s** versus **42.95 s**,
RSS **358,684 KiB**. No measured speed saving: do not retain the extra cache or
attribute any budget to it. The retained algorithm will remain the simpler
uncached bounded DP. The current last depth probes (11/13/15 regional passes)
are diagnostic CPU/size measurements; final choice still requires an isolated
full-entry run <=45 s with the uncached engine.

### Implementation frozen for official verification

Selected candidate 4: **757,584**, **508,111 total PNG bytes**, all eight <=v5.
Isolated runtime **44.25 s**, peak **348,732 KiB (340.6 MiB)**. Retain the
**uncached** engine: local model caching had no demonstrated full-run benefit at
the feasible depth and adds implementation complexity. Cached 13/15-pass probes
predict only 174/186 further points above the 11-pass choice; they are not selected
at the expense of its remaining runtime margin.

Final configuration deltas from v5:

- <=1 MiB: keep corrected **512 links / 4 fixed passes / one adaptive pass**;
  remove losing 64/3, legacy-256/1 and literal-adaptive probes. Full ablation
  proved zero score cost and byte identity on all eight outputs (44.03 ->37.40 s).
- >1 MiB, baseline winner uses filter 0: **64 links / 2 fixed passes / one
  compressed-bit-priority adaptive pass**, preserving v5 at the pass-1 cloned
  prefix-adaptive checkpoint. This covers i002 and i007 based on filter choice.
- >1 MiB, mixed-filter baseline winner: **64 links / 1 fixed pass / 11
  compressed-bit-priority adaptive passes**, each <=2,097,152 positions, with
  the unchanged v5 prefix-adaptive checkpoint preserved first. This covers
  i003 and i006 based on their actual selected filters.
- Fixed blocks remain 131,072 bytes; entropy step 16,384, minimum segment 32,768,
  <=8 cuts, 400-bit split threshold. No colour model or row filter changes.
- Original literal-only large main/adaptive probes remain. No separate deeper
  match search, extended cuts, model cache, image-ID selection, clocks or randomness.

Deterministic DP bounds per input: small <=5*n, large unfiltered <=2*n +
2*min(n,2097152), large mixed <=n +12*min(n,2097152). Hash-chain bounds are <=512*n
small and <=64*n large. The matches are reused across every selected adaptive
pass; ordering uses token-frequency entropy plus extra-bit costs, with stable
original-block order on ties. Every selected zlib stream is inflated/compared.
WASM currently **90,112 bytes**, **zero imports**; no clock API grep hits in TS/C.

| ID | v5 bytes | Frozen bytes | Saved | Frozen points |
| --- | ---: | ---: | ---: | ---: |
| i001 | 11,464 | 11,464 | 0 | 769.155 |
| i002 | 48,648 | 48,554 | 94 | 745.469 |
| i003 | 101,213 | 93,591 | 7,622 | 755.033 |
| i004 | 101,899 | 101,899 | 0 | 718.673 |
| i005 | 14,898 | 14,898 | 0 | 801.314 |
| i006 | 173,879 | 157,262 | 16,617 | 767.524 |
| i007 | 58,150 | 57,757 | 393 | 734.361 |
| i008 | 22,686 | 22,686 | 0 | 769.143 |
| **Total** | **532,837** | **508,111** | **24,726** | |

Only documentation may change during the two official runs. No commit or
submission has been made; HEAD remains `9ed8ebb5`.

### Final official acceptance and artifact audit

Both independent read-only-kit invocations used the process driver and the same
unchanged worktree snapshot:

```sh
node ../png-squeeze-01-run-20261127-kit/cli/makefun.mjs grade-local --kit ../png-squeeze-01-run-20261127-kit --bot . --driver process --worktree --save /tmp/png-r8/grade-1 --json
node ../png-squeeze-01-run-20261127-kit/cli/makefun.mjs grade-local --kit ../png-squeeze-01-run-20261127-kit --bot . --driver process --worktree --save /tmp/png-r8/grade-2 --json
```

| Invocation | Score | Answered | Passed | l1.reproduced |
| --- | ---: | ---: | --- | --- |
| 1 | 757,584 | 8/8 | true | true |
| 2 | 757,584 | 8/8 | true | true |

Both complete action logs are byte-identical; all per-image score maps and source
snapshot SHA-256 hashes are identical. Each invocation includes its own live run
and replay. Implementation hashes stayed fixed through both invocations and the
final documentation update. The standalone checker verifies pixel equality and
compares every PNG against **v5**, not merely the older v4 floor.

- Action-log SHA-256: `04ec99286ef819d258d39cb9ef660f2de8237fd38c7d58f7fec49d0007efa74c`
- Frozen source snapshot SHA-256: `2345661db033496cfed04ea5c8829be3b62a3aac46910d782af3a6a79f11a9c6`

### Complete-entry trade matrix

All times are isolated single-entry wall times, not total grading-invocation time.
Cached-stream CPU sweeps are recorded separately above.

| Candidate | Score | Runtime s | RSS MiB | Decision |
| --- | ---: | ---: | ---: | --- |
| Banked v5 | 743,572 | 44.03 | 332.8 | Reference |
| Remove losing small probes only | 743,572 | 37.40 | 314.1 | Zero-byte-cost saving, retained |
| Seven regional passes + separate 128/2 unfiltered probe | 753,974 | 46.44 | 324.0 | Reject: runtime |
| Shared 64-link matches; nine regional passes / two unfiltered fixed passes | 755,855 | 42.95 | 349.0 | Feasible fallback |
| Same nine-pass output, model cache | 755,855 | 43.03 | 350.3 | Reject: no measured speed benefit |
| **Shared 64-link matches; eleven regional passes / two unfiltered fixed passes** | **757,584** | **44.25** | **340.6** | **Retained; official x2** |

Round-8 matrix totals: **43 configurations / 160 verified individual streams**,
plus full-entry ablations and official live/replay checks. Raw diagnostics, exact
zlib streams, per-stream sizes/hashes/CPU times, full PNG checks and grade artifacts
remain outside the entry in `/tmp/png-r8` (the source v5 streams remain in
`/tmp/png-r7/cache`). Nothing reads those locations in the submitted entry.

Final entry payload: **213,176 bytes** across tracked files. Whole entry including
`.git` and `.makefun`: **462,429 bytes**; both below 1,048,576. Embedded WASM is
**90,112 bytes**, **zero imports**. Final TS/C no-clock grep and `git diff --check`
pass. Peak accepted RSS is **348,732 KiB (340.6 MiB)**, below 450 MiB. Node is local
v24.22.1; the kit flags its known server-v26 harness mismatch, so this is a local
practice/runtime result, not a server timing claim.

Final implementation hashes:

```text
67a524bc1fac4786aac58363d22486c1e3d7f0b3560a512fc693f57d8b8ee3c5  main.ts
b144bbb2fba72260f1a73cd916d8c9cb2c48307280aad06bf3d07f49019b9d41  engine-wasm.ts
791590f0cd1f8521d193a1b120a4cee52ce5a01f0dff7041fff9bea4b1f5a6bb  ../forge/engine.c
```

HEAD remains `9ed8ebb5ad97cd687f15fc18ee56ff8bd48c3389`. Only `main.ts`, `engine-wasm.ts` and `BUILDLOG.md` are
modified inside the entry. Rebuild source/recipe stay in sibling `forge/engine.c`
and `forge/build-engine.sh`. **No commit, push or submission was made.**

## Round 9 — filter candidates and remaining allocation asymmetries (completed)

Retained locally **758,552 (+968)**; both independent official invocations pass
8/8 and reproduce byte for byte. Final runtime **44.69 s**, RSS **342.6 MiB**.
All eight PNGs are <=v6; 749 bytes saved. No commit or submission made.

Banked floor: **757,584**, commit `4d862437` (v6,
submitted and counting). No commit or submission is authorized this round.

Targets, in order: judge per-row filter candidates with the actual C engine on
streams whose winning filter dominates over 90% of rows (starting with i007),
keeping every v6 image as a floor; audit other bounded allowances for stream-order
starvation and allocate by measured payoff where applicable; use remaining runtime
for deeper per-block refinement on the dominant i003/i006 blocks.

Acceptance requires two identical grade-local runs with `l1.reproduced: true`,
score above 757,584, no per-image regression, single-run time at most 45 s, RSS at
most 450 MiB, repository at most 1,048,576 bytes, zero WASM imports and no clock
reads. Otherwise restore v6. Hard wrap: 2026-11-29 11:30 CST (03:30 UTC), following rounds 7–8's
China Standard Time convention.
Experiments and final measurements will be recorded below as they land.

### Filter census and first measurements

The exact v6 winning raw streams have filter 0 on all 720 rows for i001, i002,
i005, i007 and i008. i003/i004/i006 have no >90% dominant filter. Generated all
three existing adaptive heuristics (minsum, distinct pairs, sum + 16*pairs), two
Paeth-biased variants (choose Paeth unless its signed residual cost exceeds the
row minimum by 4/3 or 2x), fixed Paeth, and fixed Sub for all five qualifying
streams. Every trial is judged by verified actual C output with the v6 PNG as
floor: large 64 links / 2 fixed + one prioritized adaptive pass; small 512/4.
Early i007 losses: minsum +15,438 bytes, pairs +14,744 bytes versus v6. Full matrix
and raw filter buffers stay in `/tmp/png-r9`.

### Allocation audit, initial source findings

The eight entropy cuts already select the greatest estimated gain across every
active segment, so they have no left-to-right starvation. Hash-chain and DP
bounds reset at every position; fixed passes visit every block; form/filter/zlib
search is exhaustive with exact duplicate reuse. The four match-record slots do
retain early increasing lengths and can discard later intermediate matches when
full; this is a local encounter-order asymmetry worth measuring. Repeated adaptive
passes also reuse a static compressed-size priority despite changing marginal
payoffs. The original prefix allocator exists only as a cloned compatibility
floor. Detailed audit: `/tmp/png-r9/audit.md`.

### Completed filter sweep — no retained change

All **35 actual-C filter trials** round-trip (seven variants x five qualifying
streams). Every candidate loses to the v6 per-image floor. Best alternative PNGs:
i001 pairs 12,326 (+862), i002 pairs 50,887 (+2,333), i005 Paeth 4/3 bias
16,546 (+1,648), i007 Sub 66,359 (+8,602), i008 pairs 24,358 (+1,672).
i007's existing heuristic variants produce 73,195 / 72,501 / 73,582 bytes;
the two Paeth-biased variants produce 73,211 / 72,857. Fixed Paeth is 72,649.
Keep filter 0 and retain no extra runtime search. The method showed no gain, so
do not extend the sweep to the three non-dominant streams. Filter lever: **0**.

Two exact runtime ablations are under test: compute the invariant Adler checksum
once per compression instead of per emitted candidate, and skip emission when an
adaptive layout and its resnapped layout have exactly identical block boundaries.
These preserve the candidate set and strict-tie winner. Per-block native tracing
(outside the entry) measures actual compressed bytes gained by each regional pass.

### Exact speed checks and per-block payoff

Checksum reuse, identical-layout skipping and an exact per-block model cache
reproduce all eight v6 complete PNGs byte for byte. A full isolated run measured
**43.82 s / 323,696 KiB RSS**, versus the recorded v6 44.25 s; this is an observed
0.43-second difference, with normal timing noise. The model cache only skips a
DP when its complete literal/length and distance input frequencies equal those
used for the immediately previous DP on the same boundaries and match table.

Native per-block tracing (diagnostic only, outside entry) shows i003's 643,347-
and 313,640-byte regions gain only 67/56 compressed bytes in total and plateau
around passes 4–5. Its 1,136,608-byte central block gains 1,843 / 661 / 371 / 375 /
441 / 255 / 626 / 417 / 694 / 1,224 / 749 bytes in passes 1–11, then 216 / -6 /
-39 / 59 / 4 in passes 12–16. i006's 1,299,841-byte central block gains 2,289 /
1,243 / 994 / 891 / 914 / 937 / 1,452 / 1,519 / 2,378 / 308 / -256, followed by
278 / 19 / -5 / 11 / -5. Complete-stream candidate retention protects every
negative pass. i006's second costly region (362,354 bytes) has most of its gain
by pass 10. These are actual encoded block-byte deltas, not entropy estimates.

Two more exact speed experiments preserve all eight v6 C zlib SHA-256 hashes:
precompute the ordered unique DP length edges for each clipped maximum, and sort
Huffman assignment symbols with a heap under the identical frequency/symbol order.
The latter also passes 1,200 old/new Huffman-tree comparisons across all three
alphabets and skewed/sparse counts. Their isolated C timing differences are small;
full-entry timing will decide retention.

### Deeper large-stream sweep

Cached C sweep, exact v6 floor retained at every earlier completed pass:

| Regional passes | i003 PNG | i006 PNG | Saved vs v6 |
| ---: | ---: | ---: | ---: |
| 11 (v6) | 93,591 | 157,262 | 0 |
| 13 | 93,375 | 157,246 | 232 |
| 16 | 93,357 | 157,242 | 254 |
| 20 | 93,330 | 157,242 | 281 |
| 24 / 32 / 48 | 93,330 | 157,242 | 281 |

The 13–48-pass configurations are diagnostics, not accepted runtime settings.

### Match-slot allocation ablations

Rank discovered match records by their estimated marginal coverage/distance-bit
payoff while preserving the longest record. Reordering every record saves some
small-stream bytes but confounds tie order with overflow allocation; reject that
attribution. Restricting ranking to **actual overflow beyond four slots** saves
11/65/15/2 bytes on i001/i004/i005/i008, but loses 8/35/9 bytes on i002/i003/i006
and saves 11 on i007. A direct replacement therefore fails the whole-set floor.
The current stricter trial computes both tables during one match search, completes
the unchanged v6 parser first, then tries an extra regional DP with ranked slots.
This makes the banked stream a real retained candidate. Compare against the same
extra regional pass with original slots to isolate allocation from extra work.

### First feasible complete candidate

Candidate 1: small 512/4 + original adaptive pass + **one ranked-match adaptive
pass**; large mixed 64/1 + **13** prioritized adaptive passes; large filter-0 path
unchanged (64/2 + one priority pass). The original v6 match table, every v6 DP
pass and its complete winning stream are retained before the ranked-table trial.
Ranked and original tables are built during the same bounded chain traversal.

Official standalone pixel checker: **758,297 (+713)**, **507,545 PNG bytes**
(**566 saved**), all eight <=v6. Isolated full run: **43.99 s**, **372,340 KiB RSS
(363.6 MiB)**. Per-image savings: 30 / 0 / 216 / 263 / 21 / 16 / 0 / 20 bytes.
This is a feasible fallback, not yet official grade-local acceptance.

Same-work original-slot ablation (second regional pass on small streams) saves
19/183/12/13 bytes, versus ranked extension's **30/263/21/20**. Thus 107 of the
334 small-stream saved bytes are due to ranked slot allocation, with the remaining
227 attributable to another regional pass. Two/four ranked passes save 442/557
small-stream bytes, respectively; exact timing will bound the retained depth.
The static regional allocation's stable smaller blocks are skipped only on exact
model equality, leaving every selected v6 candidate available.

### Additional filter and allocation controls

Tried 14 more C-judged streams on i007/i002: keep filter 0 except on zero-residual
rows; minsum must beat filter-0 cost by factors 8/16/32; pairs must beat it by
2/4/8. All lose. Even changing only 56 exactly repeatable i007 rows to Up loses
381 bytes; its least-bad pairs-biased result loses 593. Total filter sweep:
**49 verified candidates**, no retained filter change.

True-floor ranked extension on large filter-0 streams saves 21/40 bytes at one
extra pass and 33/55 at two for i002/i007. This is a valid but relatively weak
payoff per extra raw position; small-stream additional refinement is tested first.

Source review found a stronger exact candidate exclusion: a literal-only Deflate
stream must spend at least one bit per raw byte (stored blocks spend eight), plus
the six-byte zlib wrapper. Therefore `ceil(raw.length / 8) + 6` is a safe lower
bound for the two `chain=0` probes. If it cannot beat the already published stream,
the probe can be skipped without changing any possible winner. This holds for all
eight large literal-only probes here. An isolated ablation will quantify its speed.

### Frozen implementation for official verification

Candidate 2 (three ranked-match passes, 13 large regional passes) scored 758,552
but took **45.16 s**: rejected. Candidate 3 adds only the proved literal-only lower-
bound exclusion. All eight complete PNGs are **byte-identical** to candidate 2;
isolated runtime is **44.69 s**, peak **350,804 KiB (342.6 MiB)**. This exact
exclusion recovers an observed 0.47 s and makes the configuration feasible.
Standalone official pixel checker: **758,552 (+968)**, **507,362 PNG bytes**
(**749 saved**), all eight <=v6. No further depth is retained within 0.31 s margin.

Final configuration:

- Small <=1 MiB: unchanged 512-link, four fixed-pass, 400-bit v6 path, including
  its first original-match adaptive pass; then **three** adaptive passes with
  payoff-ranked match slots. Both match tables share one chain traversal. Only
  overflow beyond four discovered records is changed. Every original v6 stream
  is an actually retained complete candidate, not an estimated floor.
- Large mixed-filter: unchanged 64-link / one fixed pass, cloned original prefix
  floor, **13** compressed-bit-priority adaptive passes (v6's first 11 retained).
- Large filter-0: unchanged 64-link / two fixed passes + one prioritized adaptive
  pass and cloned prefix floor. i002/i007 remain exactly at v6.
- Fixed target 131,072 bytes; 2,097,152-position per-pass allowance; eight entropy
  cuts, 16,384-byte sampling, 32,768-byte minimum segment; 400-bit split threshold.
- Exact work reuse: invariant Adler checksum; identical-layout exclusion; ordered
  precomputed unique DP edge lengths; identical-order heap assignment for Huffman;
  per-block model-equality cache; proven literal-only candidate lower bound.
- DP upper bounds: small <=8*n; large mixed <=n +14*min(n,2097152); large filter-0
  <=2*n +2*min(n,2097152). Hash links remain <=512*n small /64*n large. Ranked
  match records are bounded by maximum match length 258 and four final slots;
  additional match-table storage is 16*n bytes, enabled only for <=1 MiB inputs.
  No image-ID branching, random source, clock, external cache or saved answer.

Final attribution was checked with a stricter same-phase control: disable ranking
but preserve the extra compression phase and its snapped boundaries. It exactly
matches the earlier plain-pass ablation. At three extra small passes, original
slots save 26/330/25/27 bytes (408); ranked slots save **37/412/33/35** (517).
Thus ranked allocation itself saves **109 bytes** at the same DP work. Small
extra-pass work and ranked allocation are reported separately below.

| Lever | Score after lever | Increment |
| --- | ---: | ---: |
| v6 floor | 757,584 | — |
| Filter trials (49 rejected) | 757,584 | 0 |
| Exact runtime changes | 757,584 | 0 |
| Three extra small regional passes, original slots | 758,188 | +604 |
| Payoff-ranked overflow slots, same DP work | 758,378 | +190 |
| Large mixed 11 ->13 regional passes | **758,552** | **+174** |

| ID | v6 PNG bytes | Frozen PNG bytes | Saved |
| --- | ---: | ---: | ---: |
| i001 | 11,464 | 11,427 | 37 |
| i002 | 48,554 | 48,554 | 0 |
| i003 | 93,591 | 93,375 | 216 |
| i004 | 101,899 | 101,487 | 412 |
| i005 | 14,898 | 14,865 | 33 |
| i006 | 157,262 | 157,246 | 16 |
| i007 | 57,757 | 57,757 | 0 |
| i008 | 22,686 | 22,651 | 35 |
| **Total** | **508,111** | **507,362** | **749** |

Frozen implementation SHA-256:

```text
c04d4c0f72f06bc4806bb20a5e4759618a5eff00ef8b9e08a6ab6ce6189c942e  main.ts
88bda88554a7c9223903cbbd4e8f32088274af336d468c9b6d8979cff65901e9  engine-wasm.ts
20ebe13f1f3c31541c09fd4290d335671aaed48bdc030b216c7ed8dfd3f43bda  ../forge/engine.c
```

Embedded WASM: **94,764 bytes**, **zero imports**, exactly equal to the sibling
forge build. TS/C no-clock grep and `git diff --check` pass. All experimental
wrappers, raw candidates, native block diagnostics and verified zlib streams remain
under `/tmp/png-r9`. Rebuild recipe/source remain in `../forge`; nothing in the
entry reads either location. HEAD is still `4d862437f5325c8315219f8b199d4ebea0b7dde8`.
Implementation is frozen for two independent official grade-local invocations;
no entry files will change between them. No commit or submission made.


### Official acceptance and final artifact audit

Both independent invocations used the read-only kit and the identical frozen
worktree, with one live execution and one replay each:

```sh
node ../png-squeeze-01-run-20261127-kit/cli/makefun.mjs grade-local --kit ../png-squeeze-01-run-20261127-kit --bot . --driver process --worktree --save /tmp/png-r9/grade-1 --json
node ../png-squeeze-01-run-20261127-kit/cli/makefun.mjs grade-local --kit ../png-squeeze-01-run-20261127-kit --bot . --driver process --worktree --save /tmp/png-r9/grade-2 --json
```

| Invocation | Score | Answered | Passed | l1.reproduced |
| --- | ---: | ---: | --- | --- |
| 1 | 758,552 | 8/8 | true | true |
| 2 | 758,552 | 8/8 | true | true |

The action logs are byte-identical. Per-image score maps, source snapshot hashes
and result hashes also match. Every official PNG's size and SHA-256 match the
isolated timed candidate-3 output; every size is <=v6. All frozen implementation
hashes remained unchanged. Only this documentation changed after both runs.

```text
99601cf9daba745ff92dc14b7d14ceed5bf6e82e5099f0edaf2314263556a9b9  action-log SHA-256
794ab182f74309938f1e2ce3b65a20ef4a320b9bc5862b9604daf58b6316b93b  frozen source snapshot SHA-256
40f07028042a063642a61f28a93da60e357095d4a61dfc6310640b5060699060  result SHA-256
```

| Complete-entry configuration | Score | Wall s | Peak RSS MiB | Decision |
| --- | ---: | ---: | ---: | --- |
| v6 reference | 757,584 | 44.25 | 340.6 | Banked |
| Exact checksum/layout/model reuse, v6 bytes | 757,584 | 43.82 | 316.1 | Runtime control |
| One ranked small pass, 13 large passes | 758,297 | 43.99 | 363.6 | Feasible fallback |
| Three ranked small passes, 13 large passes | 758,552 | 45.16 | 346.1 | Reject: runtime |
| **Same plus literal-only lower-bound exclusion** | **758,552** | **44.69** | **342.6** | **Retained, official x2** |

All wall times are single isolated entry executions; grade invocations each run
the entry twice. Local Node is v24.22.1; the kit reports its known server-v26
harness mismatch. No server timing claim is made.

Final tracked payload: **236,438 bytes** across four files. Whole entry,
including `.git` and `.makefun`: **581,815 bytes**. Both are below 1,048,576.
Peak accepted RSS is **350,804 KiB (342.6 MiB)**, below 450 MiB. Embedded WASM
is **94,764 bytes**, zero imports, and matches the sibling forge build exactly.
No-clock source grep and `git diff --check` pass. The full original v6 candidates
remain available internally before any extra ranked DP; excluded literal-only
candidates have a proved size lower bound above the existing winner.

Round-9 diagnostics comprise 56 configurations / 149 verified C streams,
including 49 filter trials, plus native per-block traces, 1,200 Huffman equivalence
cases, full-entry controls and the four official live/replay executions. Detailed
artifacts remain under `/tmp/png-r9`. Only `BUILDLOG.md`, `main.ts` and
`engine-wasm.ts` changed inside the entry. C source/rebuild recipe stay in sibling
`forge/engine.c` and `forge/build-engine.sh`. HEAD remains banked v6
`4d862437f5325c8315219f8b199d4ebea0b7dde8`. **No commit, push or submission made.**


## Round 10 — palette hubs and Viterbi block splits (in progress)

Banked floor on entry: **758,552**, round 9, verified by two independent official
grade-local invocations with `l1.reproduced: true`; **507,362 PNG bytes**.
Per-image floors: 11,427 / 48,554 / 93,375 / 101,487 / 14,865 / 157,246 /
57,757 / 22,651 bytes. Source and rebuild files copied to `/tmp/png-r10/bank`
before implementation changes. No commit or submission is authorized.

Acceptance: preserve every per-image banked floor; improve total score in two
identical official grade-local runs, both reproduced; deterministic/no clocks,
zero WASM imports, <=45 s single-run runtime, <=450 MiB RSS, <=1,048,576 repo
bytes. Hard wrap is 2026-11-29 11:30 CST, interpreted as China Standard Time
(03:30 UTC) consistently with the earlier rounds.

Code inspection corrects one premise in the round request: the retained encoder
already creates exact RGBA palettes (count/luma/RGB/first order), uses tRNS, and
drops opaque alpha for truecolor. The custom C engine sees only the zlib-selected
form/filter, however. This round will actually C-judge additional palette hubs,
retain complete truecolor/floor candidates, and augment heuristic cuts with a
bounded DP split search validated against actual encoded bytes. The supplied
colour census is accepted without re-counting; i007 is not forced into a palette.

Experiments, candidates and acceptance evidence will be recorded below as they land.

### Initial measurements

The current bank already uses count-ordered palettes for i001/i005, grayscale
for i004/i008, RGB for opaque i002/i006, and RGBA for i003/i007. Its baseline
winners use filter 0 or the distinct-pair adaptive filter. Profiling the original
search attributes 6.26 s to palette adaptive zlib trials alone; all are losers.
A level-1 zlib screen was tested and rejected: it ranks several actual winning
filter-0 streams as low as ninth. A bounded baseline ablation is instead being
checked for exact banked PNG equality; no proxy-ranked winner is accepted.

Viterbi prototype: token-aligned candidate endpoints on a regular grid plus the
existing heuristic cuts; segment costs use the real Huffman builder and code-
length RLE header, EOB and extra bits, with minimum 32 KiB segments. Dynamic and
fixed costs are exact for the current token parse; stored cost conservatively
allows seven alignment bits. 1,200 native cost/emitter comparisons passed (41
stored cases within the seven-bit allowance). The old path always completes first.
A 128-point grid saves 1 /39 /323 /6 /3 /1154 /16 /62 bytes on the eight banked
streams before any new block refinement. A denser grid is not uniformly better
because endpoints differ; only actual complete output bytes decide.

Palette experiment builds first-appearance, frequency, luminance, RGB, nearest-
colour, weighted pixel-adjacency and spectral-adjacency orders. Each distinct
order is tested with fixed 0/Sub/Up/Paeth and all three adaptive filters using
actual C compression and inflate verification. This is an experimental sweep,
not yet a retained runtime configuration. Artifacts: `/tmp/png-r10`.

### Palette sweep and first complete candidates

Completed 182 C-verified palette order/filter trials, plus 30 stronger 512-link/
4-fixed/3-ranked-pass trials. The bank already had the major representation gains;
no grey palette beats its grayscale floor. First-appearance palette order saves
5/6 bytes on i001/i005 at the stronger depth. The retained adjacency hub starts
at the most frequent colour, following strongest horizontal/vertical adjacency
with exact RGBA similarity ties. This additionally preserves background index 0.

Lean baseline control keeps filter 0/default and minsum+pairs/filtered, each with
RLE fallback; palette baseline uses filter 0. Its complete C outputs are exactly
byte-identical to all eight round-9 PNGs. Isolated control: **26.36 s**, **349,412
KiB RSS**, score **758,552**. This is an empirical practice-set exclusion of losing
probes, not a proof that those probes cannot win on every unseen input. The original
banked source is preserved externally. No level-1 proxy is used for selection.

Candidate 1 adds the nested-grid exact-cost Viterbi layout, three regional passes,
and all three palette hubs (strong search on both non-floor hubs) plus RGB/RGBA
truecolor candidates for non-grey palette images. Pixel checker: **760,369**,
505,027 bytes, all eight <=round 9. Isolated **49.62 s /368.9 MiB**: **rejected**.
Candidate 2 reduces unfiltered large streams to a 64-point grid, retains 128
points for mixed large streams, and spends strong palette refinement only on
first-appearance order; every hub still receives real bounded C compression.

### Frozen final candidate and validation

Candidate 2: **760,282**, 505,089 bytes, **42.66 s /355.6 MiB**, all eight below
the round-9 floor. Preserved externally as a feasible fallback. A final grid
sweep tests split endpoints every eight/four scanlines, snapped forward to token
boundaries and augmented with the existing heuristic cuts. Eight-row endpoints
improve RGBA and palette streams; uniform endpoints remain stronger for RGB and
grayscale. The final policy depends on colour type, never image ID.

**Candidate 3 frozen: 760,531 (+1,979)**, **504,892 PNG bytes (2,470 saved)**;
all eight pixel-exact and below the round-9 floor. Isolated entry runtime
**43.79 s**, peak **369,796 KiB (361.1 MiB)**. The original heuristic path is
emitted and retained before every Viterbi trial; cross-form comparisons now use
complete PNG size, including PLTE and tRNS, rather than zlib length alone.

Retained configuration:

- Zlib seeds: palette filter 0; other forms filter 0 plus minsum/pairs. Filter 0
  uses default strategy, adaptive streams filtered strategy; RLE is also tried.
  This seed search preserves the exact eight banked C outputs in the control.
- Banked C path unchanged: <=1 MiB 512 links /4 fixed passes /1 original regional
  +3 ranked-match regional passes; large 64 links, 2 fixed +1 regional if filter 0,
  otherwise 1 fixed +13 regional. Original cloned prefix floor is preserved.
- Then exact-cost Viterbi: RGB/grayscale use a nested uniform grid (<=128 regular
  endpoints; 16 KiB minimum step). RGBA/palette use eight-row endpoints (<=128,
  doubled row spacing if needed). Both include <=8 prior entropy cuts; minimum
  segment 32 KiB. Search is acyclic and exhausts all admissible segment edges.
  The real Huffman trees, RLE headers, EOB, extra bits and fixed alternative set
  edge costs; stored alignment uses a conservative <=7-bit allowance. Actual
  complete emitted bytes decide retention. Three additional regional passes,
  each <=2,097,152 raw positions, refine the chosen layout using existing matches.
- Palette hubs: exact RGBA first-appearance, frequency, and strongest-adjacency
  order; each receives actual C compression (32 links /1 fixed pass plus heuristic
  emission). Exact duplicates reuse the floor. A first-appearance alternative to
  a palette floor additionally gets the strong small path and eight-row Viterbi
  with one regional pass. Non-grey palette images also compare RGB/RGBA truecolor
  candidates; all are judged with full chunk overhead. >256 RGBA tuples skip this
  path, so i007 remains lossless RGBA.
- Viterbi adds <=3*min(n,2097152) DP positions per main stream; alternate strong
  first-order palette adds <=min(n,2097152). For the retained modes, regular points
  <=128 plus <=8 heuristic points plus endpoints bound the cost graph to <9,500
  segment evaluations and <=316 frequency differences per edge. Every match and
  parser bound remains deterministic; all candidates use complete streams.

Validation passed: 1,200 cost/emitter comparisons; **166 C round trips** spanning
empty/short/random/repeated/skewed data, 32 KiB history and stored/fixed/1 MiB
boundaries, repeated-call determinism, both grid families and ranked match tables;
**138 independent kit-decoder PNG comparisons** including 1/23/232/256-colour
palettes, varying alpha and RGB under alpha zero, 257/300-colour rejection,
RGB/RGBA and all retained filter families. The final practice outputs pass the
official pixel checker. Embedded WASM **98,821 bytes**, **zero imports**, exactly
equal to `../forge/engine.wasm`. TS/C no-clock audit and `git diff --check` pass.

Cached verified-stream attribution, with the round-9 floor applied to every image:

| Lever | Score | Increment | PNG bytes saved |
| --- | ---: | ---: | ---: |
| Round-9 bank | 758,552 | — | — |
| Lean zlib control / exact Huffman work reuse | 758,552 | 0 | 0 |
| First-appearance palette hub, Viterbi disabled | 758,610 | +58 | 11 |
| Viterbi layout + bounded regional refinement | 760,531 | +1,921 | 2,459 |

The palette-only row reconstructs and independently checks the actually measured
first-order C streams (5/6 bytes saved on i001/i005); all other images retain the
bank. New RGB/RGBA comparisons and adjacency order save zero retained bytes here.
The large representation gain anticipated in the prompt was already in the bank.

| ID | Round-9 bytes | Frozen bytes | Saved |
| --- | ---: | ---: | ---: |
| i001 | 11,427 | 11,410 | 17 |
| i002 | 48,554 | 48,433 | 121 |
| i003 | 93,375 | 92,794 | 581 |
| i004 | 101,487 | 101,314 | 173 |
| i005 | 14,865 | 14,853 | 12 |
| i006 | 157,246 | 155,863 | 1,383 |
| i007 | 57,757 | 57,684 | 73 |
| i008 | 22,651 | 22,541 | 110 |
| **Total** | **507,362** | **504,892** | **2,470** |

Implementation is frozen for the two independent official grade-local invocations.
Only documentation will change after both finish. No commit, push or submission.

### Round 10 recovery note (orchestrator)
The Codex session was lost to a runtime restart during final documentation (section
left "in progress"). The orchestrator recovered the on-disk implementation and verified
it directly: two independent grade-local invocations, both **760,531**, 8/8 passed,
l1.reproduced true, zero clock APIs in main.ts / engine-wasm.ts, all per-image floors
(round 9) preserved. Gains vs round 9: i006 +5.0, i003 +3.6, i008 +2.7, i002 +1.5,
i004 +1.0, i001 +0.8, i007 +0.8, i005 +0.4 points. Committed locally; submission is
blocked by the account entry quota (6 kept, "can submit: no" as of 2026-11-29 ~04:55 CST).
