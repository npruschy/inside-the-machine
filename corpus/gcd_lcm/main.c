#include <stdio.h>
static int gcd(int a, int b) { return b ? gcd(b, a % b) : a; }
static int lcm(int a, int b) { return a / gcd(a, b) * b; }
int main(void) {
    int pairs[][2] = { {12, 18}, {17, 5}, {100, 75}, {1071, 462}, {7, 7} };
    for (int i = 0; i < 5; i++) printf("gcd(%d,%d)=%d lcm=%d\n", pairs[i][0], pairs[i][1], gcd(pairs[i][0], pairs[i][1]), lcm(pairs[i][0], pairs[i][1]));
    return 0;
}
