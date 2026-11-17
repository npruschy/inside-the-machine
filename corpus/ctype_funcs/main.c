#include <stdio.h>
#include <ctype.h>
int main(void) {
    const char *s = "Hello, World 2026!";
    int up = 0, lo = 0, dg = 0, sp = 0, pu = 0;
    for (const char *p = s; *p; p++) {
        if (isupper((unsigned char)*p)) up++;
        else if (islower((unsigned char)*p)) lo++;
        else if (isdigit((unsigned char)*p)) dg++;
        else if (isspace((unsigned char)*p)) sp++;
        else if (ispunct((unsigned char)*p)) pu++;
    }
    printf("%d %d %d %d %d\n", up, lo, dg, sp, pu);
    for (const char *p = s; *p; p++) putchar(isalpha((unsigned char)*p) ? toupper((unsigned char)*p) : tolower((unsigned char)*p));
    putchar('\n');
    return 0;
}
