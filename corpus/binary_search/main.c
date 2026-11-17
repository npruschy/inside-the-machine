#include <stdio.h>
static int search(const int *a, int n, int key) {
    int lo = 0, hi = n - 1;
    while (lo <= hi) {
        int mid = lo + (hi - lo) / 2;
        if (a[mid] == key) return mid;
        if (a[mid] < key) lo = mid + 1; else hi = mid - 1;
    }
    return -1;
}
int main(void) {
    int a[16];
    for (int i = 0; i < 16; i++) a[i] = i * 7 + 3;
    int keys[] = { 3, 52, 108, 4, 0, 115 };
    for (int i = 0; i < 6; i++) printf("%d -> %d\n", keys[i], search(a, 16, keys[i]));
    return 0;
}
