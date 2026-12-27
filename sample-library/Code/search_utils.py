def locate_sorted(items, target):
    """Return the position of target in a sorted list, or -1.

    Halves the remaining range on every step, so a million items need at
    most twenty comparisons.
    """
    low, high = 0, len(items) - 1
    while low <= high:
        middle = (low + high) // 2
        if items[middle] == target:
            return middle
        if items[middle] < target:
            low = middle + 1
        else:
            high = middle - 1
    return -1


def first_not_less(items, target):
    """Leftmost index whose value is at least target."""
    low, high = 0, len(items)
    while low < high:
        middle = (low + high) // 2
        if items[middle] < target:
            low = middle + 1
        else:
            high = middle
    return low
