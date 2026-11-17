#include <stdio.h>
#include <string.h>
int main(void) {
    int src[6] = { 1, 2, 3, 4, 5, 6 }, dst[6] = { 0 };
    memcpy(dst, src, sizeof src);
    memmove(dst + 1, dst, 4 * sizeof dst[0]);
    memset(src, 0xff, 2 * sizeof src[0]);
    for (int i = 0; i < 6; i++) printf("%d,%d ", dst[i], src[i]);
    printf("\n");
    return 0;
}
