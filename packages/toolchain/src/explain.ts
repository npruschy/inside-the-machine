// Turns raw compiler/linker output into explanations a student can act on (what happened and why).

export const SUPPORTED_HEADERS = ["stdio.h", "stdlib.h", "string.h", "ctype.h", "math.h", "stdint.h", "stdbool.h", "limits.h", "assert.h", "stddef.h", "stdarg.h", "errno.h"];

/** Functions that need an operating system service which this environment does not provide. */
const NEEDS_OS = new Set([
  "open", "_open", "fopen", "freopen", "fdopen", "tmpfile", "remove", "rename", "unlink", "_unlink", "mkdir", "rmdir", "opendir", "readdir",
  "stat", "fstat", "_fstat", "lseek", "_lseek", "close", "_close", "isatty", "_isatty", "dup", "dup2", "pipe", "chdir", "getcwd",
  "system", "popen", "fork", "vfork", "execve", "execv", "execl", "execvp", "wait", "waitpid", "kill", "_kill", "getpid", "_getpid", "getppid",
  "signal", "sigaction", "raise", "alarm", "sleep", "usleep", "nanosleep", "time", "_times", "clock", "gettimeofday", "clock_gettime",
  "socket", "connect", "bind", "listen", "accept", "send", "recv", "sendto", "recvfrom", "select", "poll",
  "pthread_create", "pthread_join", "pthread_mutex_lock", "mmap", "munmap", "getenv", "setenv", "setjmp", "longjmp",
]);

const OS_MESSAGE = (name: string) =>
  `The function "${name}" needs operating system services (files, processes, network, signals or clock) that do not exist in this environment. ` +
  `Here the program lives in a virtual computer: it can only read from the input (read), write to the console (write), end (exit) and ask for memory (brk).`;

export function explainFailure(log: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (s: string) => { if (!seen.has(s)) { seen.add(s); out.push(s); } };

  for (const m of log.matchAll(/fatal error: '([^']+)' file not found/g)) {
    add(
      `The header <${m[1]}> is not available in this environment. These are: ${SUPPORTED_HEADERS.join(", ")}. ` +
        `Headers for networking, threads, system files or processes do not exist because the program has no access to those services.`,
    );
  }
  for (const m of log.matchAll(/undefined symbol: ([A-Za-z_][A-Za-z0-9_]*)/g)) {
    const name = m[1]!;
    add(NEEDS_OS.has(name)
      ? OS_MESSAGE(name)
      : `Undefined symbol: "${name}". Check that the function exists in the supported standard library and that it is spelled correctly.`);
  }
  if (/out of memory|bad_alloc|memory allocation|Cannot allocate memory/i.test(log)) {
    add("The compiler ran out of memory (Wasm module limit: 1 GiB). Check for runaway macro expansion, gigantic arrays or template recursion.");
  }
  if (out.length === 0 && /llvm aborted/.test(log)) {
    add("The compiler ended unexpectedly. If the program is very large or uses deeply nested macros, simplify it and try again.");
  }
  return out;
}
