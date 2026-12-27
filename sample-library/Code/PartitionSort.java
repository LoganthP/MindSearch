import java.util.Random;

/** Sorts in place by choosing a random pivot and splitting around it. */
public final class PartitionSort {
    private static final Random RANDOM = new Random();

    public static void sort(int[] values) {
        sort(values, 0, values.length - 1);
    }

    private static void sort(int[] v, int from, int to) {
        if (from >= to) return;
        int pivot = v[from + RANDOM.nextInt(to - from + 1)];
        int i = from, j = to;
        while (i <= j) {
            while (v[i] < pivot) i++;
            while (v[j] > pivot) j--;
            if (i <= j) { int t = v[i]; v[i++] = v[j]; v[j--] = t; }
        }
        sort(v, from, j);
        sort(v, i, to);
    }
}
