#include <stdio.h>
#include <stdlib.h>
int main(void) {
    int *p = malloc(4 * sizeof *p);
    p[0] = 123;
    free(p);
    int stale = p[0];
    (void)stale;
    printf("finished\n");
    return 0;
}
