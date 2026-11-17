#include <stdio.h>
#define CAP 8
struct stack { int data[CAP]; int top; };
struct queue { int data[CAP]; int head, tail, size; };
static int push(struct stack *s, int v) { if (s->top == CAP) return 0; s->data[s->top++] = v; return 1; }
static int pop(struct stack *s, int *v) { if (!s->top) return 0; *v = s->data[--s->top]; return 1; }
static int enqueue(struct queue *q, int v) { if (q->size == CAP) return 0; q->data[q->tail] = v; q->tail = (q->tail + 1) % CAP; q->size++; return 1; }
static int dequeue(struct queue *q, int *v) { if (!q->size) return 0; *v = q->data[q->head]; q->head = (q->head + 1) % CAP; q->size--; return 1; }
int main(void) {
    struct stack s = {0}; struct queue q = {0};
    int ok = 0, v;
    for (int i = 0; i < 10; i++) ok += push(&s, i) + enqueue(&q, i * 10);
    printf("accepted=%d\n", ok);
    while (pop(&s, &v)) printf("%d ", v);
    printf("\n");
    for (int i = 0; i < 3; i++) { dequeue(&q, &v); printf("%d ", v); }
    enqueue(&q, 999);
    while (dequeue(&q, &v)) printf("%d ", v);
    printf("\n");
    return 0;
}
