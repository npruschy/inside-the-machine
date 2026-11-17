// Example programs offered by the welcome screen. They are ordinary C programs: they are compiled and executed for
// real like anything the student types; nothing about them is precomputed.
export interface Example { id: string; title: string; blurb: string; source: string }

export const EXAMPLES: Example[] = [
  {
    id: "suma",
    title: "Adding two variables",
    blurb: "The smallest program: two variables, a sum and a result.",
    source: `int main(void) {
    int x = 5;
    int y = 3;
    int z = x + y;
    return z;
}
`,
  },
  {
    id: "funcion",
    title: "A function and a loop",
    blurb: "A function call, its stack frame and a loop that repeats it.",
    source: `#include <stdio.h>

int square(int x) {
    int result = x * x;
    return result;
}

int main(void) {
    int total = 0;
    for (int i = 1; i <= 3; i++) {
        total += square(i);
    }
    printf("total = %d\\n", total);
    return 0;
}
`,
  },
  {
    id: "dinamica",
    title: "Dynamic memory (malloc)",
    blurb: "Allocates a block on the heap, fills it and frees it.",
    source: `#include <stdio.h>
#include <stdlib.h>

int main(void) {
    int *v = malloc(4 * sizeof(int));
    for (int i = 0; i < 4; i++) {
        v[i] = i * 10;
    }
    printf("v[3] = %d\\n", v[3]);
    free(v);
    return 0;
}
`,
  },
  {
    id: "teclado",
    title: "Reading a number from the keyboard",
    blurb: "The program stops to wait for your input and carries on when you type it.",
    source: `#include <stdio.h>

int main(void) {
    int n = 0;
    printf("Type a number: ");
    scanf("%d", &n);
    printf("Twice that is %d\\n", 2 * n);
    return 0;
}
`,
  },
];

export const DEMO = EXAMPLES[0]!;
