#include <stdio.h>
int main(void) {
    int m[3][5], t[5][3];
    int v = 1;
    for (int i = 0; i < 3; i++) for (int j = 0; j < 5; j++) m[i][j] = v++;
    for (int i = 0; i < 3; i++) for (int j = 0; j < 5; j++) t[j][i] = m[i][j];
    for (int i = 0; i < 5; i++) { for (int j = 0; j < 3; j++) printf("%3d", t[i][j]); printf("\n"); }
    return 0;
}
