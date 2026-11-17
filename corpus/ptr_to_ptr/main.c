#include <stdio.h>
static void set(int **pp, int *target) { *pp = target; }
int main(void) {
    int a = 1, b = 2;
    int *p = &a;
    int **pp = &p;
    printf("%d %d\n", *p, **pp);
    set(pp, &b);
    printf("%d %d\n", *p, **pp);
    **pp = 42;
    printf("%d %d\n", a, b);
    char *names[] = { "alpha", "beta", "gamma" };
    char **q = names;
    for (int i = 0; i < 3; i++) printf("%s ", *q++);
    printf("\n");
    return 0;
}
