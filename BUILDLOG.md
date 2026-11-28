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
