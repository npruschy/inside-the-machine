#include <stdio.h>
struct point { int x, y; };
struct rect { struct point tl, br; char name[8]; };
static int area(const struct rect *r) { return (r->br.x - r->tl.x) * (r->br.y - r->tl.y); }
int main(void) {
    struct rect r = { {1, 2}, {6, 9}, "box" };
    printf("%s area=%d\n", r.name, area(&r));
    struct rect copy = r;
    copy.br.x = 11;
    printf("%d %d\n", area(&r), area(&copy));
    printf("size ok=%d\n", sizeof(struct point) == 8);
    return 0;
}
