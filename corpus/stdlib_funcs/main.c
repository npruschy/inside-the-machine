#include <stdio.h>
#include <stdlib.h>
int main(void) {
    printf("%d %d %d\n", atoi("1234"), atoi("-56abc"), atoi("zzz"));
    printf("%ld %ld\n", strtol("0x7f", NULL, 16), strtol("777", NULL, 8));
    char *end;
    long v = strtol("42 rest", &end, 10);
    printf("%ld [%s]\n", v, end);
    printf("%d %d %d\n", abs(-9), abs(9), abs(0));
    div_t d = div(-17, 5);
    printf("%d %d\n", d.quot, d.rem);
    srand(7);
    int a = rand(), b = rand();
    srand(7);
    printf("deterministic=%d range=%d\n", a == rand() && b == rand(), a >= 0 && a <= RAND_MAX);
    return 0;
}
