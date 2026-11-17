/* Same _write/_read/_exit/sbrk interface as build/sysroot/runtime/syscalls.c, but implemented with
 * the HTIF proxy-syscall protocol so the program can run on Spike without a proxy kernel.
 * Only used for the Spike differential/sanity tests; user programs in the browser use ecall. */
#include <stddef.h>
#include <stdint.h>
#include <errno.h>

volatile uint64_t tohost __attribute__((section(".tohost"), aligned(64)));
volatile uint64_t fromhost __attribute__((section(".tohost"), aligned(64)));

static volatile uint64_t magic_mem[8] __attribute__((aligned(64)));

static long htif_syscall(uint64_t n, uint64_t a0, uint64_t a1, uint64_t a2) {
    magic_mem[0] = n; magic_mem[1] = a0; magic_mem[2] = a1; magic_mem[3] = a2;
    __asm__ volatile("fence" ::: "memory");
    tohost = (uint64_t)(uintptr_t)magic_mem;
    while (fromhost == 0) {}
    fromhost = 0;
    __asm__ volatile("fence" ::: "memory");
    return (long)magic_mem[0];
}

long _write(int fd, const void *buf, size_t n) { return htif_syscall(64, fd, (uintptr_t)buf, n); }
long _read(int fd, void *buf, size_t n)        { return htif_syscall(63, fd, (uintptr_t)buf, n); }

extern void __itm_flush_stdout(void);

void _exit(int code) {
    __itm_flush_stdout();
    tohost = ((uint64_t)code << 1) | 1;
    for (;;) {}
}

extern char __heap_start;
extern char __stack_top;
static char *brk_cur;
#define STACK_RESERVE (1u << 20)

void *sbrk(ptrdiff_t inc) {
    if (!brk_cur) brk_cur = &__heap_start;
    char *want = brk_cur + inc;
    if (want < &__heap_start || want > &__stack_top - STACK_RESERVE) { errno = ENOMEM; return (void *)-1; }
    char *old = brk_cur;
    brk_cur = want;
    return old;
}
