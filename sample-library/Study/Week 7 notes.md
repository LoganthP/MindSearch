# Week 7

A classifier that says "no tumour" to everyone is right 99 percent of the time and completely useless. Counting correct answers hides the mistakes that matter.

## Four kinds of outcome

Put the results in a two-by-two confusion matrix: true positives, false positives, false negatives, true negatives.

- Precision: of everything we flagged, how much was right?
- Recall: of everything we should have flagged, how much did we find?
- F1-score: the harmonic mean, which is low if either one is low.

## Do not mark your own homework

Never score on the same rows you trained on. Split into five folds, hold one out each time, and report the average. When classes are rare, keep their share equal in every fold.

## Curves

The ROC curve looks good even on badly unbalanced data. Prefer the precision-recall curve there.
