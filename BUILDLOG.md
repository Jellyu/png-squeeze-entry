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
