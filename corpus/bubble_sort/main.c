#include <stdio.h>
static void bubble(int *a, int n) {
    int swaps = 0;
    for (int i = 0; i < n - 1; i++)
        for (int j = 0; j < n - 1 - i; j++)
            if (a[j] > a[j + 1]) { int t = a[j]; a[j] = a[j + 1]; a[j + 1] = t; swaps++; }
    printf("swaps=%d\n", swaps);
}
int main(void) {
    int a[] = { 64, 34, 25, 12, 22, 11, 90, 5, 77, 1 };
    bubble(a, 10);
    for (int i = 0; i < 10; i++) printf("%d ", a[i]);
    printf("\n");
    return 0;
}
