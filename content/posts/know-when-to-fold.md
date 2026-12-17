---
slug: know-when-to-fold
number: "02"
title: "Know When to Fold: When Can You Trust a Co-Folded Pose?"
summary: "Auditing ~2,600 protein–ligand structures across AlphaFold 3, Boltz-1, Chai-1, and Protenix: why interface confidence (ipTM) still orders poses on new chemistry, yet collapses as a trust cutoff."
subtitle: "Co-folding models predict the 3D pose of a drug molecule inside a protein. Alongside each prediction, they output a 0-to-1 interface alignment score (ipTM), where 0.8 or higher is widely treated as a confident prediction. We audited ~2,600 structures across AlphaFold 3, Boltz-1, Chai-1, and Protenix. Even on new chemistry, ipTM still scores correct poses higher than failed ones, yet the same score carries far lower accuracy on unfamiliar molecules than on familiar ones."
tag: "Biomolecular Co-Folding"
date: "2026-12-16"
dateDisplay: "16 Dec 2026"
updatedDisplay: "17 Dec 2026"
readTime: "24 min read"
repo: "https://github.com/mettafore/know-when-to-fold"
repoLabel: "mettafore/know-when-to-fold"
stat1Value: "88% → 38%"
stat1Label: "AF3 ground-truth accuracy at ipTM ≥ 0.8"
stat1Sub: "Among AF3 predictions scored ipTM ≥ 0.8, 88% match the true crystal pose within 2 Å on familiar molecules, falling to 38% on unfamiliar ones. Protenix falls from 87% to 15%."
stat2Value: "11×–39×"
stat2Label: "Lower odds at the same ipTM score"
stat2Sub: "Take two predictions given the same ipTM score: across all four models, an unfamiliar molecule has 11× to 39× lower win-to-loss odds of matching the crystal pose than a familiar one."
stat3Value: "0–3%"
stat3Label: "Unfamiliar coverage at 80% accuracy"
stat3Sub: "Even if you push the ipTM cutoff up to 0.98 to keep 80% crystal-match accuracy, usable coverage collapses: only 0% to 3% of unfamiliar predictions survive on any model."
---

Give a modern protein–ligand co-folding model (AlphaFold 3 `[1]`, Boltz-1 `[2]`, Chai-1 `[3]`, or Protenix `[4]`) a protein sequence and a drug molecule written as a line of text, called a SMILES string, and it hands back a predicted 3D binding pose. It also reports how confident it is. The main score for the binding site itself is the protein–ligand interface score **`ipTM`**, scaled from `0` to `1`.

Most benchmarks ask a **ranking** question: *out of the 25 poses the model sampled, does confidence put the best pose at #1?* Yet in 74.6% of model–target ensembles, all 25 sampled poses either succeed together or fail together `[5]`. You cannot rank your way to a pose that was never sampled. If all 25 poses sit in the wrong pocket, even a perfect ranker hands a medicinal chemist a wrong structure. The decision that matters before acting on a prediction is **abstention**: ***"is this prediction trustworthy enough to act on, or should I throw all 25 poses away?"***

A natural way to answer that question is a fixed `ipTM` cutoff. AlphaFold 3's output guide describes `ipTM` above `0.8` as a confident, high-quality prediction, below `0.6` as a likely failure, and the range in between as a grey zone `[6]`. That guidance was written for whole complexes. In this post we test the simplest version of it on the ligand's own interface score: trust a pose when `ipTM ≥ 0.8`. A fixed cutoff like this is also what *Runs N' Poses*'s public reviewers asked to see tested, a `"standardized normal cutoff (e.g. 0.8)"` `[7]`.

We audit that cutoff across ~2,400–2,700 protein–ligand structures in the *Runs N' Poses* benchmark `[8]`. We split them into complexes that closely resemble something in the training data, which we call **familiar**, and complexes that do not, which we call **novel**. One honest caveat up front: this label needs the solved crystal structure, so it can only be assigned after the fact. When a close template already exists in the Protein Data Bank (PDB), the public archive of solved structures, even a simple template-copying baseline performs well `[9]`. Novel complexes are where co-folding has to earn its keep:

- **AlphaFold 3 at `ipTM ≥ 0.8`:** **88% accurate** on familiar complexes, dropping to **38% accurate** on novel ones.
- **Protenix at `ipTM ≥ 0.8`:** **87% accurate** on familiar complexes, dropping to **15% accurate** on novel ones, while still scoring **89% of its novel predictions** at `0.8` or above.
- **Across all four models:** `ipTM` still *ranks* poses on novel complexes, **but what the number itself means shifts dramatically**. As we show step by step in Section 2, inside the same `ipTM` score band, a novel complex has **11× to 39× lower odds** of a correct pose than a familiar one. For AlphaFold 3 and Protenix, a novel pose scored `≥ 0.8` is more likely wrong than right.

---

## 1. How Confidence, Novelty, and Accuracy Are Measured

Before we look at the data, here are the three quantities every table and chart in this post uses. All three come directly from the *Runs N' Poses* benchmark `[8]` so our numbers stay comparable with published results.

1. **What `ipTM` actually measures (`0` to `1`, computed *during* inference with zero access to ground truth):**
   - **First, what is a `TM-score`?** In structural biology, `TM-score` (*Template Modeling score* `[10]`) compares two 3D structures on a `0`-to-`1` scale, where `1` means an exact match. Unlike a raw average atom distance, it limits how much any single badly placed region can drag the score down. One wildly wrong part does not ruin the whole score.
   - **Why *"predicted"* and *"interface"*?** At prediction time, the model has no access to the real experimental structure, so it cannot measure the true `TM-score`. Instead, it predicts how far off each pair of atoms might be `[1]` and summarizes the boundary between the protein and the ligand into **`ipTM`** (*interface predicted TM-score*). In plain words, it is the model's blind self-grade on: *"if I hold the protein pocket steady, how accurately did I place the ligand inside it?"*
   - **Why one cutoff for all four models:** Boltz-1 `[2]`, Chai-1 `[3]`, and Protenix `[4]` all build on AlphaFold 3's confidence-head design. So we apply the same `ipTM ≥ 0.8` cutoff to all four. That is our choice for this audit. No developer documents it as the rule for their model.
   - **Which version of the score:** Boltz-1 and Chai-1 export two versions of the interface score. One holds the protein steady, which we call `prot_lig`. The other holds the ligand steady, which we call `lig_prot`. Our headline numbers use `prot_lig`. The *Runs N' Poses* paper uses `lig_prot`, which ranks poses slightly better. Section 3 shows that switching makes Boltz-1 look worse on our test, not better.

2. **Familiar (`80–100`) vs. Novel (`0–40`) training similarity:** Every test complex in *Runs N' Poses* `[8]` entered the PDB **after** September 30, 2021, the training cutoff of AlphaFold 3, Boltz-1, and Protenix. Chai-1's cutoff is slightly earlier, and Boltz-2, a newer model, has a later one that Section 3 handles separately. So **none of the four headline models trained on these exact crystals**. Even so, a newly solved structure can look almost identical to an older complex, or look completely new. To score that resemblance from `0` to `100`, *Runs N' Poses* multiplies two match percentages against the closest pre-cutoff training structure. The result is called **`SuCOS-pocket`**:
   - **3D ligand overlap, `SuCOS` `[11]`, `0`–`100`:** how closely the test ligand's 3D shape and chemical features, such as rings, charges, and hydrogen-bond donors and acceptors, line up with the training ligand.
   - **Binding-pocket coverage, `pocket_qcov`, `0`–`100`:** a protein is a chain of amino acids, often called *residues*. After the two proteins are aligned, this score measures what share of the test pocket's residues line up with positions in the training pocket.
   - Multiplying them, for instance `50 × 60 / 100 = 30`, means a test complex only lands in **`80–100` ("Familiar", ~29% of the dataset)** when *both* the pocket and the ligand closely match training data. If either side is unfamiliar, the score drops into **`0–40` ("Novel", ~16% of the dataset)**. So "novel" here means the pocket, the ligand, or both look new. Complexes in between, such as `70 × 90 / 100 = 63`, belong to neither group and are left out of the two-way comparison.

3. **When a pose counts as "correct" (`1 / 0`, computed *after* inference against the experimental structure):** Each model generates 25 candidate poses per target (5 random seeds × 5 samples), sorts them by its internal `ranking_score`, and returns its top-ranked pose. That pose is then graded against the **experimental crystal structure**. Each ligand in a crystal counts as its own target. Because some models failed to return a scored prediction on a subset of ligands, the count ranges from 2,424 targets for Boltz-1 to 2,704 for AlphaFold 3. Following *Runs N' Poses* `[8]`, a pose counts as **correct (`1`)** only if it passes two checks at once:
   - **`RMSD < 2.0 Å`:** after the pockets are superimposed, the root-mean-square distance between predicted and true ligand atoms is under 2 Ångströms. This is the classic docking threshold. It is an average, so a few atoms can still be further off.
   - **`lDDT-PLI > 0.8`:** *local Distance Difference Test for Protein–Ligand Interactions* `[12]`. For every nearby protein–ligand atom pair in the real crystal, this checks whether the predicted distance stays close to the true distance across four strictness tolerances: within `0.5`, `1`, `2`, and `4` Ångströms. Averaging the pass rates gives a `0`-to-`1` score, so `> 0.8` means over 80% of those local distance checks pass. That catches cases where the ligand lands near the right coordinates inside a badly folded pocket.
   - Other studies sometimes use a single check, `RMSD < 2 Å` alone or `lDDT-PLI > 0.8` alone, or a looser `RMSD < 4 Å` threshold. We checked all three. The Familiar-to-Novel drop holds under every one. One conclusion does change under the looser rule, and Section 5 shows which.

---

## 2. Same Score, Different Meaning: Why Benchmarks Missed It

![Same ipTM, Different Meaning](../figures/fig1_same_score_different_meaning.png)

Plot each model's claimed `ipTM` on the x-axis against its actual win rate on the y-axis (**Figure 1**), and the split jumps off the page. The dotted diagonal (`y = x`) shows where the points would sit if you read `ipTM` as a probability of success: a score of `0.80` would mean an 80% win rate. On **Familiar (`80–100`, green)** complexes, the curves sit on or above that diagonal, so the models are accurate or even too cautious. On **Novel (`0–40`, red)** complexes, every red curve drops far below it, meaning the model succeeds far less often than its score suggests. The dashed vertical line marks the `0.8` cutoff. To keep the curves smooth, this figure groups scores into five bands of width `0.2`. The tables below use ten bands of width `0.1`.

How steep is that drop inside the **same `ipTM` band**? To be fair to model developers, `ipTM` is a predicted geometric alignment score. No author claims that `ipTM = 0.85` literally equals an 85% chance of passing our accuracy check. Even so, if practitioners use `ipTM` to decide which predictions to trust, the same score band ought to signal roughly the same reliability on novel complexes as on familiar ones. Take AlphaFold 3 in the band just above `0.8` up to `0.9`, which holds `156` familiar targets and `97` novel targets:
- **Familiar (`80–100`) targets in this band:** AF3 gets **125 of 156** right, or **80%**. Its odds of being right are `125 / 31 = 4.0 to 1`.
- **Novel (`0–40`) targets in this band:** AF3 gets **23 of 97** right, or **24%**. Its odds of being right drop to `23 / 74 = 0.31 to 1`.
- **Comparing the two:** `4.0 / 0.31` is roughly **13× lower odds** inside that single band. To combine all ten bands from `0.0` to `1.0` into one number, we use a standard weighted average of the per-band comparisons called the **Mantel–Haenszel odds ratio** `[13]`. It needs only counting, with no model fitting. Across all bands, a novel target has **16× lower odds** of being right on AlphaFold 3. Resampling whole protein families 1,000 times puts that between 10× and 24×. Across all four models the odds ratio runs from **11× to 39×**.

One caveat on where that number comes from. For AlphaFold 3 and Protenix, most of the comparison comes from bands above `0.8`. Boltz-1 and Chai-1 rarely score a novel complex that high, so for them almost all of it comes from bands below `0.8`. The gap is real for all four models, but only for AlphaFold 3 and Protenix does it sit right on the cutoff.

Why did the main benchmark papers miss this? Two major studies evaluated confidence on this exact dataset: *Runs N' Poses* `[8]` and **CORE** `[5]`, a November 2026 Oxford study that measures 3D agreement across a model's 25 sampled poses. Both studies asked how well confidence *orders* winners above losers, not whether a fixed cutoff keeps its meaning from familiar to novel targets. CORE split its results by training similarity and measured **`ROC-AUC`**, the chance that a randomly chosen correct pose outscores a randomly chosen failed pose, where `0.50` is a coin flip and `1.00` is perfect ordering. *Runs N' Poses* `[8]` tuned a cutoff on equal-sized samples of correct and failed poses and reported a flat `70–90%` accuracy across similarity bins for Boltz-1.

One independent September 2026 note by **ƒons Research** `[14]` did look past ordering. They used labeled benchmark data to tune a custom confidence cutoff for a target mistake rate, and found it still made three times as many mistakes on the least-similar molecules. In daily work, though, most chemists do not tune custom cutoffs on thousands of solved structures first. They read the raw `ipTM` off the screen, apply the standard `0.8` rule of thumb, and decide whether to trust the pose or spend lab money testing it. Below, we show what happens to that everyday rule across five models, why pooled averages hide the damage, and why neither rescaling the scores nor raising the cutoff fixes novel targets. First, here is what the benchmark papers saw on ranking:

| Model | Familiar `ROC-AUC` | Novel `ROC-AUC` | Novel lower odds in same `ipTM` band `[13]` |
|---|---:|---:|---:|
| **AlphaFold 3** | `0.59` | `0.69` | **16×** |
| **Boltz-1** | **`0.80`** | **`0.84`** | **11×** |
| **Chai-1** | `0.70` | `0.70` | **26×** |
| **Protenix** | `0.60` | `0.63` | **39×** |

As the table shows, **ranking genuinely survives novelty**. Boltz-1 is the strongest ranker overall and even ticks up from `0.80` on familiar targets to `0.84` on novel ones, while AlphaFold 3 rises from `0.59` to `0.69`. CORE found the same thing independently: across seven models, `ipTM`'s `ROC-AUC` was highest, `0.80`, on the least similar complexes `[5]`. Note that our `ROC-AUC` compares top-ranked poses across different targets, not the 25 poses of one target.

So how can `ROC-AUC` stay strong on novel chemistry while a fixed `ipTM ≥ 0.8` rule collapses? Because **`ROC-AUC` only checks relative order inside one group, and is completely blind to where the numbers sit relative to a fixed cutoff**. Picture a toy model on novel chemistry that scores every correct pose `0.92` and every failed pose `0.85`. What is its `ROC-AUC`? A perfect **`1.00`**, because every winner still outranks every loser. Yet what happens to a chemist applying the standard `ipTM ≥ 0.8` cutoff? **Every single failed pose at `0.85` clears the `0.8` bar anyway.** Ranking only asks whether winners sit above losers. Abstention needs the scores themselves to stay anchored to your cutoff. On novel complexes, the rare winners still outscore the losers, which keeps `ROC-AUC` healthy. Yet for AlphaFold 3 and Protenix, failed poses still flood above `0.8` and drag down the actual win rate.

To see what filtering at `ipTM ≥ 0.8` actually buys you, compare three numbers for each model: **base accuracy** across all targets before any filter, the share **kept at `ipTM ≥ 0.8`**, and **precision at `ipTM ≥ 0.8`**, meaning what fraction of those kept poses are actually right:

| Model | Familiar: base accuracy | Familiar: kept at `ipTM ≥ 0.8` | Familiar: precision at `ipTM ≥ 0.8` | Novel: base accuracy | Novel: kept at `ipTM ≥ 0.8` | Novel: precision at `ipTM ≥ 0.8` |
|---|---:|---:|---:|---:|---:|---:|
| **AlphaFold 3** | `87.5%` | `75%` *(594/792)* | **88.4%** | `27.4%` | `51%` *(225/445)* | **37.8%** |
| **Boltz-1** | `81.0%` | `21%` *(143/689)* | **98.6%** | `17.4%` | `3%` *(10/379)* | **60.0%** |
| **Chai-1** | `85.2%` | `23%` *(167/742)* | **95.8%** | `15.9%` | `7%` *(27/403)* | **48.1%** |
| **Protenix** | `86.6%` | **`91%`** *(688/759)* | **87.2%** | `14.6%` | **`89%`** *(374/419)* | **15.2%** |

Putting **base accuracy** next to **precision at `ipTM ≥ 0.8`** exposes a **stopped-clock effect** on Protenix. Protenix keeps `91%` of familiar predictions and `89%` of novel predictions at `ipTM ≥ 0.8`, whether its pose is right or wrong. Among novel complexes, 57 of its 61 correct poses clear `0.8`, and so do 317 of its 358 failed ones. Because failures get nearly the same `0.9+` scores as successes, its `ROC-AUC` is just `0.60`, barely above a coin flip. On familiar chemistry, Protenix's base accuracy is already `86.6%`, so keeping almost everything at `ipTM ≥ 0.8` yields `87.2%` precision by base-rate coincidence, the way a stopped clock is right twice a day. On novel chemistry, base accuracy falls to `14.6%`, and the same `ipTM ≥ 0.8` filter yields just `15.2%` precision, leaving the chemist wrong `85%` of the time.

---

## 3. Two Traps in Pooled Evaluation: Subgroup Cancellation and Score Direction

Suppose you audit confidence the standard machine-learning way, by pooling the entire benchmark together and computing **Expected Calibration Error**, or **`ECE`**. `ECE` splits the `0.0`-to-`1.0` score scale into ten `0.1`-wide buckets, measures the gap between the model's average score and its actual win rate inside each bucket, and takes a size-weighted average across all ten buckets. A score of `0.00` means the scores match the win rates perfectly.

As noted in Section 2, raw `ipTM` is a predicted geometric score rather than a trained probability, so we do not expect raw `ECE` to be `0.00`. In Section 4, we will fit curves that translate `ipTM` into probabilities. Even before that, any offset between `ipTM` and actual win rates ought to stay at least roughly **consistent** between familiar and novel chemistry. Checking raw `ECE` here exposes a dangerous illusion: on all `2,424` targets pooled together, **Boltz-1 looks well calibrated out of the box at `ECE = 0.052`**. Slice the same data by training similarity in **Figure 2**, and that apparent calibration falls apart:

![Boltz-1 Reliability Diagram](../figures/fig2_boltz_illusion.png)

- **On the green Familiar curve for `80–100` similarity:** Boltz-1 sits well *above* the diagonal. In the `0.6–0.7` band, familiar targets succeed `84%` of the time. Across all familiar targets, its average `ipTM` sits `16` percentage points below its true win rate, making it systematically **underconfident**, with `ECE = 0.164`.
- **On the red Novel curve for `0–40` similarity:** Boltz-1 drops *far below* the diagonal. In that same `0.6–0.7` band, novel targets succeed only `29%` of the time. Across all novel targets, its average `ipTM` sits `26` percentage points above its true win rate, making it heavily **overconfident**, with `ECE = 0.257`.
- **On the dashed dark-grey curve pooling all targets together:** the pool also holds 1,356 middle-similarity complexes. Mixed together, the misses above and below the line largely cancel, and the pooled curve hugs the diagonal at `ECE = 0.052`. A score can look calibrated on average yet mislead you in every subgroup that matters. Checking calibration group by group, an idea known in machine learning as *multicalibration* `[15]`, is designed to catch exactly this.

There is a second trap hiding in the benchmark files: **which direction of interface `ipTM` you read**. Picture the protein binding pocket as a large keyhole made of roughly 300 amino acids, and the drug molecule as a tiny key made of roughly 30 atoms. For AlphaFold 3 and Protenix, the benchmark exports identical values in both directions. For Boltz-1 and Chai-1, the two directions differ:
1. **Protein-anchored `ipTM`, named `prot_lig` and used in all our charts above:** hold the large protein keyhole steady and judge how accurately the tiny ligand key sits inside it. Read this column, and Boltz-1 looks cautious. Its pooled `ECE` is `0.05`, and it gives `ipTM ≥ 0.8` to only `3%` of novel targets.
2. **Ligand-anchored `ipTM`, named `lig_prot` and used in the *Runs N' Poses* paper `[8]`:** hold the tiny ligand key steady and judge how the entire protein sits around it. Read this column instead, and Boltz-1 is not cautious at all. Its pooled `ECE` jumps seven-fold to **`0.35`**, and it gives `ipTM ≥ 0.8` to **`63%` of novel targets, of which only `25%` succeed**. Chai-1 shifts in the same direction, giving `ipTM ≥ 0.8` to `19%` of novel targets, with `45%` succeeding. `lig_prot` does order poses slightly better overall: `ROC-AUC` ticks up from `0.79` to `0.81` on Boltz-1, and from `0.70` to `0.77` on Chai-1.

Crucially, **neither column escapes the Familiar-to-Novel shift**. In the same `lig_prot` `ipTM` band, novel targets still face **14× lower odds** of success on Boltz-1 and **21× lower odds** on Chai-1. Which model looks humble and which looks overconfident flips with a column name. The collapse across novelty does not.

Does training a newer generation on more structures fix this? **Boltz-2** `[16]` moved its training cutoff from September 2021 to June 2023. To test both generations fairly, we compared them on the 950 post-June-2023 ligands that both were tested on. Measured against the pre-June-2023 PDB, 120 of those are novel, spread across `80` protein families. On those novel targets, accuracy barely moves, from `17%` to `19%`, a difference of about three correct poses. Average overconfidence, though, jumps from **`26` to `41` percentage points**, and novel `ECE` rises from **`0.26` to `0.42`**. Resampling whole protein families puts that jump between `7` and `22` points, so it is not noise. On familiar targets Boltz-2 lifts accuracy from `81%` to `90%`, but that comparison favours Boltz-2: the similarity score is measured against Boltz-2's 2023 cutoff, so some "familiar" complexes were still new to Boltz-1. What the data do show is that more training data did not make confidence more honest on novel complexes.

---

## 4. Why Global Grade-Curving Fails

Before testing any mathematical fix, look directly at the raw `ipTM` scores for failed red poses versus correct green poses across both regimes in **Figure 3**:

![Familiar vs Novel ipTM Box Plots](../figures/fig_iptm_boxplots.png)

Two facts jump out of **Figure 3** and explain everything that follows in Sections 4 and 5:
1. **Failed poses still receive high `ipTM` scores in both regimes, while the mix of outcomes flips upside down.** On Protenix, the failed red median does not drop at all, ticking from `0.93` on Familiar to `0.96` on Novel. Even on AlphaFold 3, where the failed red median dips from `0.88` to `0.76`, the top quarter of failed novel poses still sits between `0.88` and `0.99`. Meanwhile, the outcome ratio inverts. On the left, green winners outnumber red losers by 4 to 7 times. On the right, red losers outnumber green winners by 3 to 6 times.
2. **Boltz-1 and Chai-1 separate winners from losers far better vertically**, which is why their `ROC-AUC` is much stronger. Even on Boltz-1, however, the `313` red novel failures reach up to `0.82`, overlapping the top of the `66` green novel winners.

With that picture in mind, consider the first natural engineering fix: if raw `ipTM` was never trained to be a probability, why not translate it into one after the fact?

In machine learning, this is called **post-hoc recalibration**, and it works like a teacher curving raw exam scores onto real pass rates. The *Runs N' Poses* dataset `[8]` already labels each target with a `cluster` ID that groups closely related binding pockets together. We split those clusters into five folds, so no cluster appears on both sides of the fit-and-test boundary. Rotating through all five folds, we fit the calibration curve on four folds, roughly `80%` of the clusters, and score the fifth. Repeating across all five rotations gives a calibrated probability for every target, each computed by a curve that never saw its cluster. A handful of crystals, 8 to 10 per model, contribute two ligands in different clusters, and those can land in different folds. With only two numbers to fit, that cannot meaningfully help the curve. To respect AlphaFold 3's non-commercial output terms, we fit curves only on the three open-output models: Boltz-1, Chai-1, and Protenix. The two standard tools are:
- **Platt scaling** `[17]`: fits a two-parameter logistic regression curve, `1 / (1 + exp(-(a × ipTM + b)))`, on the four fitting folds. Learning just a slope `a` and a shift `b`, it stretches and shifts raw `ipTM` along a smooth upward S-curve to match observed win rates.
- **Isotonic regression** `[18]`: sorts the four fitting folds by `ipTM` and merges any out-of-order neighbours until win rates form a free-form, upward-only staircase, without forcing an S-curve shape.

Look at the first two numerical columns below. Pooled across the entire benchmark, global Platt scaling looks like a magic fix, cutting Protenix's overall `ECE` from `0.373` all the way down to **`0.013`**, while isotonic regression reaches `0.021` to `0.052` across all three models. Now read across to the Familiar and Novel columns, and **global recalibration repeats the subgroup-cancellation illusion from Section 3**:

| Model | Overall: raw `ECE` | Overall: Platt `ECE` | Familiar: Platt signed error | Familiar: Platt `ECE` | Novel: Platt signed error | Novel: Platt `ECE` |
|---|---:|---:|---:|---:|---:|---:|
| **Boltz-1** | `0.052` | **`0.038`** | `−16.7 pts` | `0.168` | `+19.3 pts` | `0.193` |
| **Chai-1** | `0.115` | **`0.068`** | `−25.3 pts` | `0.253` | `+34.1 pts` | `0.341` |
| **Protenix** | `0.373` | **`0.013`** | `−31.6 pts` | `0.316` | `+40.3 pts` | `0.403` |

Take **Protenix** to see the arithmetic behind that failure. Across all `2,619` of its predictions in the analysis, Protenix's top pose passes our accuracy check **`55.4%`** of the time. A global Platt curve sees only the score. It cannot tell whether the ligand is familiar or novel. Protenix gives both groups almost the same scores, averaging `0.924` on familiar targets and `0.914` on novel ones, so the curve has to give them almost the same probabilities, close to that pooled win rate. Platt's average output is **`55.0%` on Familiar** and **`54.9%` on Novel**, which is badly wrong for both:
- **On Familiar targets:** `55.0%` claimed minus `86.6%` actual win rate equals **`−31.6` percentage points of underconfidence**, pushing Familiar `ECE` *up* from `0.076` to `0.316`.
- **On Novel targets:** `54.9%` claimed minus `14.6%` actual win rate equals **`+40.3` percentage points of overconfidence**, with Novel `ECE = 0.403`.

Isotonic regression lands in the same trap, leaving Familiar targets underconfident by `16` to `30` percentage points and Novel targets overconfident by `19` to `36` percentage points. When familiar and novel predictions share the same `ipTM` values but carry opposite win rates, no single score-to-probability curve can fit both groups well. **Bottom line: global recalibration helps in places, but it cannot fix the Familiar-versus-Novel split.** Protenix's novel `ECE` does drop from `0.77` to `0.40`. But it trades one overall error for two opposite subgroup errors, and familiar Protenix gets worse, from `0.08` to `0.32`. Recalibration does not improve ranking either. Because each fold gets its own curve, `ROC-AUC` barely moves for Boltz-1 and Chai-1 and actually drops for Protenix, from `0.60` to `0.55` under Platt scaling.

---

## 5. What If You Already Know Your Target Is Novel? Moving the Cutoff

Suppose you skip global curving altogether. What if you already suspect your target is novel, and you simply push your `ipTM` cutoff way past `0.80`, even up to `0.95` or `0.98`, until your failure rate drops to **`20%`** or below, equivalent to at least an **`80%` win rate**?

To test every possible cutoff at once, we sweep the threshold from `0.00` to `1.00` and plot a **Risk–Coverage curve** `[19]` in **Figure 4**. On the x-axis, **Coverage** is the percentage of targets you keep at or above a given cutoff. On the y-axis, **Risk** is the percentage of failed poses among the ones you kept. Two rules keep this curve honest. First, we only test cutoffs at actual score values, so tied scores, such as AlphaFold 3's two-decimal `ipTM` values, are always kept or dropped together. Second, when reporting coverage under the `20%` error ceiling, we require **at least `10` kept predictions**, so a handful of lucky poses at `0.99` cannot claim a fake `0%` error.

![Risk vs Coverage on Novel and Familiar Ligands](../figures/fig3_risk_coverage.png)

**Figure 4** is the practical climax of this audit:
- **Right panel, Familiar (`80–100`):** at `100%` coverage on the far right, keeping every prediction with no filter at all already sits below the dashed `20%` error ceiling for all four models, because `81%` to `88%` of familiar poses start out correct.
- **Left panel, Novel (`0–40`):** at `100%` coverage, **`73%` to `85%` of novel poses start out wrong**. As you raise the `ipTM` cutoff and move left toward smaller coverage, the curves do slope downward, confirming again that `ipTM` carries real ranking signal. Yet the starting error is too high. For AlphaFold 3 and Protenix, failed novel poses crowd into the same `0.90–0.99` scores as the rare winners. Boltz-1 and Chai-1 score lower overall, but their failures still reach as high as their winners.

To put error bars on these numbers, we cannot simply resample individual predictions at random. A benchmark like *Runs N' Poses* often contains several structures from the same protein family, such as ten different inhibitors solved against the same kinase. Resampling individual rows would treat those ten related structures as ten independent coin flips and make our uncertainty look artificially narrow. Instead, we group predictions by protein family, giving `252` to `304` clusters per slice, and resample **entire families** with replacement `1,000` times `[20]`. Because the best cutoff is picked on the same data it is scored on, read these ranges as descriptive, not as guarantees for future targets:

| Model | Novel: starting error rate | Novel: best observed coverage at `≤ 20%` error | Novel: resampling range | Familiar: coverage at `≤ 20%` error |
|---|---:|---:|---:|---:|
| **AlphaFold 3** | `72.6%` | **`2.9%`** | `0.0% – 8.8%` | **`100.0%`** |
| **Boltz-1** | `82.6%` | **`0.0%`** | `0.0% – 14.6%` | **`100.0%`** |
| **Chai-1** | `84.1%` | **`0.0%`** | `0.0% – 0.0%` | **`100.0%`** |
| **Protenix** | `85.4%` | **`2.4%`** | `0.0% – 9.7%` | **`100.0%`** |

Read that middle column plainly. **On novel complexes, no `ipTM` cutoff keeps more than 3% of predictions at 80% accuracy, on any of the four models.** Even those few percent rest on tiny counts. AlphaFold 3's `2.9%` is 11 correct poses out of 13 kept, and Protenix's `2.4%` is 8 out of 10. Require at least 20 kept predictions, and all four models drop to `0%`. Since each cutoff was picked after seeing the answers, these are best-case numbers.

The picture changes if "correct" only means the ligand landed in roughly the right place. Under `RMSD < 4 Å` alone, AlphaFold 3 keeps `19.6%` and Boltz-1 `24.0%` of novel predictions at 80% accuracy, even with a 20-prediction floor. Protenix keeps `10.3%`, and Chai-1 none. So on novel complexes, a very high `ipTM` can sometimes flag the right *pocket*. It cannot flag an accurate *pose*.

That does not make the models useless on novel targets. At `15%` to `20%` coverage on **Figure 4**, Boltz-1 and AlphaFold 3 cut the error rate from `73%`–`83%` down to roughly `39%`–`46%`. That gives medicinal chemists a useful shortlist to inspect by eye and check with their own experience. What `ipTM` alone cannot do is replace those checks with an automatic `0.8` or `0.95` trust badge.

---

## 6. What Comes Next, and Honest Limits

Why does this matter more here than in an ordinary machine-learning benchmark? Every model gets worse on unfamiliar data. Three things make it costlier here. First, AlphaFold 2 taught structural biologists to trust its self-reported confidence, which tracked real accuracy well on newly solved protein structures `[21]`. It is natural to carry that trust over to ligands. Second, unfamiliar chemistry is not a rare edge case. It is exactly where co-folding would be most useful, since familiar complexes can often be handled by copying a known template `[9]`. Third, the published evaluations `[5, 8]` measured confidence with ranking-style metrics. Those hold up across novelty, so a cutoff that quietly changes meaning had nowhere to show up.

Does that mean co-folded poses are useless on novel chemistry? Not at all. As **Figure 3** showed, Boltz-1 and Chai-1 already separate novel winners from novel losers vertically. `ipTM` just cannot finish the job alone when failures outnumber winners 3 to 6 times. Two ideas seem worth testing next:
1. **Novelty estimated at prediction time:** our novelty score needs the solved crystal. A usable version would estimate how far a query sits from the training data using only the protein sequence and the 2D chemical structure of the ligand, so confidence can be read against the right curve.
2. **3D agreement between sampled poses:** Oxford's *CORE* score `[5]` checks how closely a model's 25 sampled poses agree with each other. For each pose, it takes the distances to its three closest neighbours, caps each at `2 Å`, and averages them. Poses that sit in a tight group score high. It does not use `ipTM`, and its code is public at [github.com/oxpig/core-score](https://github.com/oxpig/core-score). Whether CORE keeps its meaning on novel complexes, alone or combined with agreement across different model families, is the question for our next post.

### Limitations and Reproducibility

- **The novelty label needs the answer:** `SuCOS-pocket` `[8]` compares solved crystal structures against training pockets, so it is an audit label rather than something you could compute before predicting. Our two groups are the two ends of eight similarity bins, `[0, 20, 30, 40, 50, 60, 70, 80, 100]`. Accuracy does not fall smoothly in between. The lowest bin, `0–20`, beats `20–30` for all four models, because about 28% of it is common cofactors. Chai-1's training cutoff, January 2021, is earlier than the September 2021 cutoff our similarity scores use, so some complexes we label familiar may have been new to Chai-1. We have not measured how many.
- **Common cofactors:** our main tables include common biological helper molecules such as `ATP`, `AMP`, and `NAD` that recur across hundreds of training structures. Re-running the analysis without every ligand that has `100` or more chemically similar training entries leaves the Familiar-to-Novel calibration collapse intact across all four models. One ranking number does move: Chai-1's novel `ROC-AUC` drops from `0.70` to `0.63`.
- **The score-to-ligand match uses the crystal:** when a crystal holds several copies of a ligand, the benchmark uses the experimental structure to decide which chain-pair `ipTM` belongs to which ligand. Switching its matching rule from `lDDT-PLI` to `RMSD` changes the `≥ 0.8` decision on only 1 to 5 predictions per model, but a real deployment would have to make this match without the crystal.
- **Geometry only, not chemistry:** "correct" here means geometric agreement with the crystal, measured by `RMSD` and `lDDT-PLI`. It does not check bond lengths, ring flatness, or atomic clashes. *Runs N' Poses* also publishes **PoseBusters** `[22]` results for these predictions as a small separate file. We have not joined them yet.
- **Static crystal reference and licence terms:** X-ray crystallography captures one static snapshot of a binding site that may be flexible. AlphaFold 3 predictions are governed by the [AlphaFold 3 Output Terms](https://github.com/google-deepmind/alphafold3/blob/main/OUTPUT_TERMS_OF_USE.md). We only measure them and never use them to fit or train any model.

All analysis notebooks, bootstrap checks, and figure-generation scripts reproduce from the public Zenodo archive in a single `uv` environment at [github.com/mettafore/know-when-to-fold](https://github.com/mettafore/know-when-to-fold), permanently archived as `v1.0` at [doi:10.5281/zenodo.25301700](https://doi.org/10.5281/zenodo.25301700).

---

## References

- `[1]` Abramson et al. *Accurate structure prediction of biomolecular interactions with AlphaFold 3.* Nature (2024).
- `[2]` Wohlwend et al. *Boltz-1: Democratizing Biomolecular Interaction Modeling.* bioRxiv (2024).
- `[3]` Chai Discovery. *Chai-1: Decoding the molecular interactions of life.* bioRxiv (2024).
- `[4]` ByteDance AML AI4Science. *Protenix: Advancing Structure Prediction Through a Comprehensive AlphaFold3 Reproduction.* bioRxiv (2025).
- `[5]` Broster, Popovic, Kondinskaia, Deane & Imrie. *Structural Agreement Indicates Prediction Accuracy For Protein-Ligand Co-Folding.* [arXiv:2611.27058](https://arxiv.org/abs/2611.27058) (Nov 2026). Code: [github.com/oxpig/core-score](https://github.com/oxpig/core-score).
- `[6]` Google DeepMind. *AlphaFold 3 Output Documentation.* [github.com/google-deepmind/alphafold3/blob/main/docs/output.md](https://github.com/google-deepmind/alphafold3/blob/main/docs/output.md).
- `[7]` Chrispens, Hazelwood & Fraser. *PREreview of "Have protein-ligand co-folding methods moved beyond memorisation?"* [prereview.org/reviews/15708197](https://prereview.org/reviews/15708197) (2025).
- `[8]` Škrinjar, Eberhardt, Studer, Tauriello, Schwede & Durairaj. *Evaluating generalization in protein–ligand cofolding methods.* Nature Structural & Molecular Biology (2026), [doi:10.1038/s41594-026-01797-5](https://doi.org/10.1038/s41594-026-01797-5). Preprint: *Have protein-ligand co-folding methods moved beyond memorisation?* [bioRxiv 10.1101/2025.02.03.636309v3](https://www.biorxiv.org/content/10.1101/2025.02.03.636309v3.full). Dataset (~430 MB tabular release): [Zenodo 18366081](https://zenodo.org/records/18366081).
- `[9]` Fülöp, Šícho & Dehaen. *TEMPL: A Template-Based Protein–Ligand Pose Prediction Baseline.* Journal of Chemical Information and Modeling 65(20), 11149–11157 (2025), [doi:10.1021/acs.jcim.5c01985](https://doi.org/10.1021/acs.jcim.5c01985).
- `[10]` Zhang & Skolnick. *Scoring function for automated assessment of protein structure template quality (TM-score).* Proteins (2004).
- `[11]` Leung, Bodkin, von Delft, Brennan & Morris. *SuCOS is Better than RMSD for Evaluating Fragment Elaboration and Docking Poses.* ChemRxiv (2019).
- `[12]` Robin, Studer, Durairaj, Eberhardt, Schwede & Walters. *Assessment of protein-ligand complexes in CASP15 (lDDT-PLI).* Proteins 91(12), 1811–1821 (2023).
- `[13]` Mantel & Haenszel. *Statistical aspects of the analysis of data from retrospective studies of disease.* JNCI (1959).
- `[14]` ƒons Research. *Co-folding confidence signals fail conditional coverage under structural distribution shift.* [fonsresearch.com](https://fonsresearch.com) (Sep 2026).
- `[15]` Hébert-Johnson, Kim, Reingold & Rothblum. *Multicalibration: Calibration for the (Computationally-Identifiable) Masses.* ICML (2018).
- `[16]` Passaro et al. *Boltz-2: Towards Accurate and Efficient Binding Affinity Prediction.* bioRxiv (2025).
- `[17]` Platt. *Probabilistic Outputs for Support Vector Machines and Comparisons to Regularized Likelihood Methods.* Advances in Large Margin Classifiers, MIT Press (1999).
- `[18]` Zadrozny & Elkan. *Transforming Classifier Scores into Accurate Multiclass Probability Estimates.* KDD (2002).
- `[19]` El-Yaniv & Wiener. *On the Foundations of Noise-free Selective Classification.* Journal of Machine Learning Research 11, 1605–1641 (2010).
- `[20]` Efron & Tibshirani. *An Introduction to the Bootstrap.* Chapman & Hall / CRC (1993).
- `[21]` Jumper et al. *Highly accurate protein structure prediction with AlphaFold.* Nature 596, 583–589 (2021).
- `[22]` Buttenschoen, Morris & Deane. *PoseBusters: AI-based docking methods fail to generate physically valid poses or generalise to novel sequences.* Chemical Science 15, 3130–3139 (2024).
