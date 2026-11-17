#include <stdio.h>
static int add(int a, int b) { return a + b; }
static int sub(int a, int b) { return a - b; }
static int mul(int a, int b) { return a * b; }
typedef int (*op_t)(int, int);
struct entry { const char *name; op_t fn; };
static int apply(op_t f, int a, int b) { return f(a, b); }
int main(void) {
    struct entry table[] = { {"add", add}, {"sub", sub}, {"mul", mul} };
    for (int i = 0; i < 3; i++) printf("%s(9,4)=%d\n", table[i].name, apply(table[i].fn, 9, 4));
    return 0;
}
