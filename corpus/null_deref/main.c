#include <stdio.h>
struct s { int a; int b; };
int main(void) {
    struct s *p = NULL;
    printf("before\n");
    printf("%d\n", p->b);
    printf("after\n");
    return 0;
}
