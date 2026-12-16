---
slug: equirna
number: "01"
title: "How an Equivariant Model Picks the Right RNA Shape"
subtitle: "How EquiRNA (ICLR 2025) scores predicted 3D RNA structures larger than any it trained on, the learned pooling trick that handles variable atom counts, and four open questions on size generalization, symmetry, and calibrated uncertainty."
tag: "Geometric Deep Learning · RNA"
date: "2026-10-29"
dateDisplay: "29 Oct 2026"
readTime: "11 min read"
ogImage: "https://mettafore.github.io/assets/figures/dark/equirna_fig1_equivariance.png"
---

**TL;DR**

- RNA's 3D shape decides what it does, which makes it a drug target.
- EquiRNA (ICLR 2025) picks the best predicted RNA structure from hundreds of guesses. It is the best scorer in its benchmark.
- Its key trick turns inputs of different sizes into fixed-size messages. You can reuse it anywhere set sizes vary.
- Open questions: its lead fades on the largest RNAs, it fails on symmetric RNAs, and it gives no confidence score.

I spent an enjoyable day with one paper: EquiRNA (ICLR 2025) `[1]`. It teaches a neural network to judge RNA 3D structures, and to keep judging well on RNA structures larger than any it trained on.

---

## Why RNA shape matters

RNA is not just a messenger between DNA and protein. Many RNAs do their job through their 3D shape, like a key in a lock: a molecule binds only where its shape fits. Proteins and most drugs work the same way.

- **The ribosome**, the machine that builds every protein, has RNA at its core, and the RNA does the chemistry.
- **Riboswitches** fold around a small molecule and switch a gene on or off.
- **Many antibiotics**, such as linezolid, work by binding bacterial ribosomal RNA, not a protein.
- **Risdiplam**, approved in 2020 for spinal muscular atrophy, is a small-molecule drug that acts on RNA splicing.

The bigger reason: only about 1.5% of the human genome codes for protein. Much more of it is copied into RNA that never becomes protein (non-coding RNA), and some of that RNA plays a part in disease `[2]`. Also, most drugs work by fitting into a pocket on a protein, and many proteins that drive a disease (for example, a faulty protein that makes cancer cells grow) have no such pocket. Their RNA is made before the protein, so a drug that binds the RNA can stop the problem earlier. Together, this gives drug designers many more targets. To design drugs for RNA, you need its 3D shape. Experiments to measure it are slow and hard, especially for large RNAs, so we predict it.

Quick vocabulary: RNA is a chain of **nucleotides**. There are four kinds: adenine (A), uracil (U), guanine (G) and cytosine (C). Each nucleotide has about 20 heavy (non-hydrogen) atoms, so a 200-nucleotide RNA has about 4,000.

---

## The task: pick the best dart

RNA structure prediction usually works in two steps. A **generator** makes many guesses of the 3D shape. A **scorer** picks the best one. EquiRNA is a scorer.

Think of darts. The bullseye is the real structure. The generator (here, FARFAR2 `[3]`, the RNA version of [Rosetta](https://rosettacommons.org)) throws a few hundred darts for each RNA. None hits the bullseye. The scorer's only job is to point at the dart closest to it, without being able to see the bullseye.

That last part is the point. In the benchmark, the real structure is known, so we can grade the scorer. In real use, the shape is unknown, so the scorer must judge each guess from the guess alone. The benchmark makes this harder on purpose: every test RNA is larger than any training RNA, so the scorer must work out of distribution. AlphaFold `[4]` does something similar with its confidence score, [pLDDT](https://www.ebi.ac.uk/training/online/courses/alphafold/inputs-and-outputs/evaluating-alphafolds-predicted-structures-using-confidence-scores/plddt-understanding-local-confidence).

The model is trained to predict each candidate's **RMSD** (the average distance, in ångströms, between the candidate's atoms and the true ones) and to pick the lowest. The two metrics used to grade it are explained with the results below.

---

## How EquiRNA works: bottom up

A scorer must give the same answer if you rotate or move the molecule. The RNA's quality does not depend on your coordinate system.

Networks with this property built in are called **E(3)-equivariant**. E(3) is the set of all rigid moves in 3D space: rotations, reflections and shifts. Two words matter here:

- **Equivariant:** the output changes in the same way as the input. You already know one case: a CNN. Shift a cat 10 pixels to the right, and its feature map shifts 10 pixels to the right too. For molecules: rotate the molecule, and the force on each atom rotates with it.
- **Invariant:** the output does not change. After the shift, the CNN still says "cat". For molecules: rotate the molecule, and its energy or quality score stays the same.

![Equivariant outputs turn with the input. Invariant outputs do not change.](../../assets/figures/dark/equirna_fig1_equivariance.png)

A scorer has equivariant arrows internally and an invariant score at the end.

Why not train an ordinary network on randomly rotated copies of the data? You can, but then the network learns the rule only approximately, and it needs more data to learn it. Built-in equivariance guarantees the rule for free.

EquiRNA is built on EGNN `[5]` (E(n)-Equivariant Graph Neural Network, 2021), one of the cheapest networks of the E(3)-equivariant kind. It is a graph neural network: each atom is a node, and atoms pass messages to their neighbours.

One EGNN layer in EquiRNA (Eq. 1 of the paper) looks like this. Atom \(i\) has a position \(x_i\) and a feature vector \(h_i\). The \(\phi\) functions are small MLPs. `rbf` is a standard way to turn a single distance into a small vector that the MLP can use more easily. \(N\) is the number of atoms in the part being processed (the backbone or the base, see below).

$$
\begin{aligned}
m_{ij} &= \phi_m\!\left(\mathrm{rbf}(\|x_i - x_j\|),\, h_i,\, h_j\right) \\[4pt]
x'_i &= x_i + \frac{1}{N - 1} \sum_{j \neq i} (x_i - x_j)\, \phi_x(m_{ij}) \\[4pt]
h'_i &= h_i + \phi_h\!\left(h_i,\, \sum_{j \neq i} m_{ij}\right)
\end{aligned}
$$

- **Message \(m\):** built from distances only. Rotate the molecule and \(m\) does not change. It is invariant.
- **Position \(x\):** moves along the arrows \((x_i - x_j)\). These arrows rotate with the molecule, so \(x\) is equivariant. All direction information lives here.
- **Feature \(h\):** built from invariant messages, so it is invariant.

Why EGNN, and not the higher-order models I have been studying, like MACE `[6]` or Equiformer `[7]`? Cost. A 200-nucleotide RNA has about 4,000 heavy atoms. Higher-order models keep richer features that store directions and orientations, not only distances. The maths that combines these features (tensor products) gets expensive at that size. EGNN keeps direction information through coordinates at a fraction of the cost.

The model follows the RNA's own anatomy. Each layer has three levels, run in this order:

1. **Atom level.** Each nucleotide has two parts, and EquiRNA runs a separate EGNN inside each part so the backbone network learns the shared part once while the base network specialises:
   - The ribose-phosphate backbone (ribose is the sugar), which is the same in every nucleotide.
   - The base (A, U, G or C), which is what makes nucleotides different.

2. **Subunit level.** Attention between backbone atoms and base atoms models how the two parts of one nucleotide interact.

3. **Nucleotide level.** Each nucleotide talks to its nearest nucleotides in 3D space. These are often far apart in the sequence: folding brings them together.

![Each layer zooms out: atoms, then one nucleotide, then the whole fold.](../../assets/figures/dark/equirna_fig2_three_levels.png)

The model stacks three such layers. Then it sums the nucleotide features and an MLP predicts the RMSD. Training uses a Smooth L1 (Huber) loss, so very bad candidates do not dominate the gradient.

This is a simplified view. Refer to [the paper](https://proceedings.iclr.cc/paper_files/paper/2025/file/691fe5a436d53e23c08fbbb2da529617-Paper-Conference.pdf) for the full mathematical details.

---

## The trick I liked most: fixed-size messages

Here is the problem. When two nucleotides talk, they need a summary of how their atoms sit relative to each other. The raw material is a table of distances: one row for each atom of nucleotide \(i\), one column for each atom of nucleotide \(j\). Call it \(D\), with size \(N_i \times N_j\). But A and G have more atoms than C and U, so the table has a different shape for each pair. The MLP that turns the table into a message needs an input of one fixed size. It is the same trouble as feeding images of different sizes to a classifier that expects one size.

The fix: multiply the table by a small learned matrix on each side. These matrices squeeze the rows and the columns down to the same size \(d\), whatever \(N_i\) and \(N_j\) are. Think of it as a learned pooling:

$$
m_{ij} = W_i^{\top}\!\left(p_i p_j^{\top} \odot D_{ij}\right) W_j
$$

- **\(D\)** is the table of distances from above. Distances do not change under rotation, so the message stays invariant. \(\odot\) means entry-by-entry multiplication.
- **\(W\)** is the template. It holds a learned set of \(d\) numbers for each atom, chosen by what element the atom is (C, N, O or P) and which spot it occupies in which nucleotide type (for example, the second carbon atom in an A nucleotide). \(W_i\) has \(N_i\) rows and \(d\) columns.
- **\(p\)** gives each atom a learned importance score, so \(p_i p_j^{\top}\) weights every atom pair (a pair counts more when both atoms are important). That needs one score per atom position, about 80 numbers in total (about 20 atoms × 4 nucleotide types), instead of thousands of free weights for every atom pair.
- The product is **\(d \times d\)** whatever \(N_i\) and \(N_j\) are. The size dimension disappears. In the paper, \(d = 32\), so every message is `32 × 32`.

![Whatever the atom counts, every message comes out d by d.](../../assets/figures/dark/equirna_fig3_template_pooling.png)

One last step. A and G have more atoms than C and U, so their messages would be larger just from atom count. The model divides each message by its own length (its Frobenius norm: the square root of the sum of its squared entries). Then only the pattern matters, not the scale:

$$
\hat{m}_{ij} = m_{ij} / \|m_{ij}\|_F
$$

I like it because it is reusable anywhere set sizes vary: residues, fragments, molecules. And because each atom type has one shared template, what the model learns on small RNAs carries over to bigger ones. In the paper's tests, removing the templates raises the mean RMSD from `18.22` to `20.03`.

The second size trick is **random neighbour sampling**. During training, each nucleotide finds its 26 nearest neighbours and keeps a random 16. It works like dropout on edges: the model sees many neighbourhoods and does not overfit to those of small RNAs. (The paper does not say whether it also samples at test time.)

---

## What the results show

EquiRNA is the best scorer on every metric in the paper. The authors built a new benchmark, `rRNAsolo`, that trains on RNAs of 50–100 nucleotides and tests on 100–200, so the test RNAs are always larger. Test-set numbers, lower is better:

How to read the table:

- **RMSD** (root-mean-square deviation) is the average distance, in ångströms, between a candidate's atoms and the true structure's atoms. Lower is better. The table shows the RMSD of the candidate the model picked, as the mean or median over all test RNAs. This mixes the scorer's skill with how good the candidates were.
- **Relative ranking** sorts all candidates of one RNA from best to worst by true RMSD, then asks where the model's pick landed. `0` means it picked the best candidate. `0.5` means it did no better than a random pick. `1` means it picked the worst. This measures the scorer alone.

| Model | Mean RMSD (Å) | Median RMSD (Å) | Relative ranking |
|---|---:|---:|---:|
| **EquiRNA** | **18.22** | **17.79** | **0.280** |
| Equiformer | 19.22 | 18.20 | n/a |
| GET | 20.03 | 19.19 | 0.423 |
| RDesign | 20.22 | 19.34 | 0.476 |
| dyMEAN | 20.91 | 20.52 | 0.603 |
| ARES | 20.98 | 20.89 | 0.591 |
| EGNN | 20.99 | 20.42 | 0.435 |
| PaxNet | 21.64 | 21.53 | 0.628 |

*Test-set results on `rRNAsolo` (lower is better). Relative ranking: `0` = best pick, `0.5` = random; `n/a` = not reported. Source: tables in the EquiRNA paper (ICLR 2025).*

The relative-ranking column is the most telling. On these larger test RNAs, three earlier models do worse than a random pick (above `0.5`): PaxNet, dyMEAN and ARES `[8]`. Plain EGNN, the network EquiRNA is built on, scores `0.435`. EquiRNA's three levels and size tricks take that to `0.280`, far ahead of every other model.

One detail stood out. Look at the Equiformer row in the table. Equiformer is a general-purpose higher-order model with no RNA-specific design. The paper reports it only in the appendix, yet it lands within 1 Å of EquiRNA (`19.22` vs `18.22`). To me it was one of the most interesting rows, for two reasons. One: it suggests that a strong generic model gets most of the way without hand-built RNA design, so swapping a stronger atom-level model such as MACE into EquiRNA's three-level structure might add more. Two: it fits the symmetry problem in question 3 below.

---

## Four questions it left me with

These four questions came up while I read the paper and looked closely at its figures and appendix. They are open questions. I am curious what the answers are.

**1. How far does size generalisation reach?** The paper's Figure 5 splits the validation and test RNAs by size. EquiRNA's lead over the best other model is about `4.4 Å` at 100–110 nucleotides, `2.5 Å` at 110–120, and under `1 Å` above 120. So the gain is biggest just above the training sizes and fades on the largest RNAs. With only a handful of RNAs per size bin, this could be noise. It could also be the generator: for big RNAs, even FARFAR2's best dart is far from the bullseye. Relative ranking per size bin would separate the scorer's skill from the darts' quality.

![EquiRNA lead shrinks from 4.4 Å to 0.6 Å as RNAs get longer.](../../assets/figures/dark/equirna_fig4_size_generalization.png)

**2. Does the sum readout fight size generalisation?** The final prediction is an MLP applied to the *sum* of nucleotide features. A test RNA twice as long gives a sum about twice as large, so the MLP sees inputs outside its training range. All candidates of one RNA share that shift, so the ranking may survive, but only if the MLP stays monotonic out there. Mean or attention pooling would be a simple ablation. The loss may add a second cause. RMSD grows with RNA size, so one regression loss across sizes mixes scales: a big RNA with a small relative error can cost more than a small RNA. A loss that ranks candidates of the same RNA ignores size, because it only compares candidates of one RNA. Both ideas are testable.

![When neighbours are symmetric, the arrows cancel and the atom has nowhere to go.](../../assets/figures/dark/equirna_fig5_symmetry_cancellation.png)

**3. Why do symmetric RNAs fail?** Appendix M shows that the failures are symmetric structures. There is a neat reason `[9]`. EGNN moves each atom by a sum of arrows from its neighbours. When the neighbours sit symmetrically, the arrows cancel and the sum is zero, so no direction information passes. The higher-order features in MACE or Equiformer store orientations, not only arrows, and they do not cancel this way. That may also explain why Equiformer comes so close.

**4. Can the scorer say how sure it is?** Picking a candidate is really a confidence question: "how sure am I that this one is close?" AlphaFold answers it with pLDDT. An RNA scorer with calibrated uncertainty could flag exactly the cases above, large and symmetric RNAs, as low confidence. This is the question that interests me a lot because it would help when the model is used in the real world.

One more practical point. Newer predictors (AlphaFold 3, RhoFold+, DRfold2) now produce candidates too, and the paper's appendix shows that a shift in generator costs some accuracy. A scorer trained on those candidates would be closer to how people predict RNA today.

---

## What I take away

Until this week I did not know RNA scoring was a field. What stays with me is the design style: start from the molecule's anatomy, use a cheap equivariant backbone, and add a few precise tricks where the real problem is. The template trick alone is worth knowing for anyone who works with sets of different sizes.

If you work on RNA structure, I would love to hear where these questions are already answered.

---

## References

- `[1]` Li, Cen, Huang, Wang & Song. *Size-Generalizable RNA Structure Evaluation by Exploring Hierarchical Geometries.* ICLR (2025), [OpenReview PDF](https://proceedings.iclr.cc/paper_files/paper/2025/file/691fe5a436d53e23c08fbbb2da529617-Paper-Conference.pdf).
- `[2]` Childs-Disney et al. *Targeting RNA structures with small molecules.* Nature Reviews Drug Discovery (2022), [PMC9360655](https://pmc.ncbi.nlm.nih.gov/articles/PMC9360655).
- `[3]` Watkins, Rangan & Das. *FARFAR2: Improved de novo Rosetta prediction of complex global RNA folds.* Structure (2020), [PMC8034642](https://pmc.ncbi.nlm.nih.gov/articles/PMC8034642).
- `[4]` Jumper et al. *Highly accurate protein structure prediction with AlphaFold.* Nature 596, 583–589 (2021), [doi:10.1038/s41586-021-03819-2](https://www.nature.com/articles/s41586-021-03819-2).
- `[5]` Satorras, Hoogeboom & Welling. *E(n) Equivariant Graph Neural Networks.* ICML (2021), [arXiv:2102.09844](https://arxiv.org/abs/2102.09844).
- `[6]` Batatia, Kovacs, Simm, Ortner & Csanyi. *MACE: Higher Order Equivariant Message Passing Neural Networks for Fast and Accurate Force Fields.* NeurIPS (2022), [arXiv:2206.07697](https://arxiv.org/abs/2206.07697).
- `[7]` Liao & Smidt. *Equiformer: Equivariant Graph Attention Transformer for 3D Atomistic Graphs.* ICLR (2023), [arXiv:2206.11990](https://arxiv.org/abs/2206.11990).
- `[8]` Townshend et al. *Geometric deep learning of RNA structure (ARES).* Science (2021), [doi:10.1126/science.abe5650](https://www.science.org/doi/10.1126/science.abe5650).
- `[9]` Joshi, Bodnar, Mathis, Cohen & Liò. *On the Expressive Power of Geometric Graph Neural Networks.* ICML (2023), [arXiv:2301.09308](https://arxiv.org/abs/2301.09308).

---

*Originally published on [Substack](https://luvsuneja.substack.com/p/how-an-equivariant-model-picks-the).*
