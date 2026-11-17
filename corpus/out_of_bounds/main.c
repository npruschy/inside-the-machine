#include <stdio.h>
int main(void) {
    int a[4] = { 1, 2, 3, 4 };
    volatile int idx = 6;
    int junk = a[idx];
    (void)junk;
    printf("finished\n");
    return 0;
}
