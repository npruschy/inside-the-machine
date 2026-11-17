#include <stdio.h>
#include <string.h>
int main(void) {
    char a[32] = "risc";
    char b[16] = "-v machine";
    strcat(a, b);
    printf("%s len=%d\n", a, (int)strlen(a));
    printf("cmp=%d %d %d\n", strcmp("abc", "abd") < 0, strcmp("b", "a") > 0, strcmp("x", "x"));
    char c[32];
    strcpy(c, a);
    c[4] = '_';
    printf("%s\n", c);
    printf("%s\n", strchr(a, 'm'));
    printf("%d\n", (int)(strstr(a, "mach") - a));
    printf("%d %d\n", memcmp("abcd", "abce", 4) < 0, memcmp("zz", "zz", 2));
    return 0;
}
