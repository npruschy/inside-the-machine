#include <stdio.h>
#include <string.h>
static void reverse(char *s) {
    for (int i = 0, j = (int)strlen(s) - 1; i < j; i++, j--) { char t = s[i]; s[i] = s[j]; s[j] = t; }
}
static int is_palindrome(const char *s) {
    int n = (int)strlen(s);
    for (int i = 0; i < n / 2; i++) if (s[i] != s[n - 1 - i]) return 0;
    return 1;
}
int main(void) {
    char s[] = "inside the machine";
    reverse(s);
    printf("%s\n", s);
    printf("%d %d\n", is_palindrome("racecar"), is_palindrome("riscv"));
    return 0;
}
