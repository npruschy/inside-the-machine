#include <stdio.h>
#include <stdlib.h>
#include <string.h>
int main(void) {
    int *a = malloc(4 * sizeof *a);
    for (int i = 0; i < 4; i++) a[i] = i + 1;
    a = realloc(a, 12 * sizeof *a);
    for (int i = 4; i < 12; i++) a[i] = (i + 1) * 10;
    int sum = 0;
    for (int i = 0; i < 12; i++) sum += a[i];
    printf("sum=%d first=%d\n", sum, a[0]);
    int *z = calloc(16, sizeof *z);
    int zeros = 0;
    for (int i = 0; i < 16; i++) zeros += z[i] == 0;
    printf("zeros=%d\n", zeros);
    char *s = malloc(32);
    strcpy(s, "heap string");
    printf("%s %d\n", s, (int)strlen(s));
    free(a); free(z); free(s);
    return 0;
}
