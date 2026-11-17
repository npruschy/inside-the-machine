#include <stdio.h>
#include <stdlib.h>
int main(void) {
    size_t total = 0;
    int blocks = 0;
    for (;;) {
        void *p = malloc(256 * 1024);
        if (!p) break;
        total += 256 * 1024;
        blocks++;
    }
    printf("malloc returned NULL after %d blocks, more than 1 MiB: %d\n", blocks > 0, total > 1024 * 1024);
    void *again = malloc(16);
    printf("small allocation still %s\n", again ? "works" : "fails");
    return 0;
}
