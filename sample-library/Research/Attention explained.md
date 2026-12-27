# How a model decides which words matter

Each word is turned into three vectors: a query, a key and a value. Comparing one word's query with every other word's key gives a set of weights, and the weighted sum of the values becomes the new meaning of the word.

In "the animal didn't cross the street because it was tired", the weights for *it* fall mostly on *animal*. Change *tired* to *wide* and they move to *street*.

Several of these run side by side, so one can follow grammar while another follows reference. BERT reads in both directions. Models that write text may only look backwards.
