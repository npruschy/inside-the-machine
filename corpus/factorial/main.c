#include <stdio.h>
static unsigned fact(unsigned n) { return n <= 1 ? 1u : n * fact(n - 1); }
int main(void) {
    for (unsigned i = 0; i <= 12; i++) printf("%u! = %u\n", i, fact(i));
    return 0;
}
