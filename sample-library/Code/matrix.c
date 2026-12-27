#include <stdio.h>
#include <stdlib.h>

/* Multiply two n by n matrices. The loop order i, k, j walks memory in
   sequence, which is several times faster than i, j, k on large inputs. */
void multiply(const double *a, const double *b, double *out, int n) {
    for (int i = 0; i < n * n; i++) out[i] = 0.0;
    for (int i = 0; i < n; i++)
        for (int k = 0; k < n; k++) {
            double r = a[i * n + k];
            for (int j = 0; j < n; j++) out[i * n + j] += r * b[k * n + j];
        }
}
