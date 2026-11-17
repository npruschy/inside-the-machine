# @itm/emulator — CPU RV32IM

Emulador de un solo hart RV32IM, sin MMU. Es TypeScript puro, sin dependencias del navegador, y se prueba en Node.
Nunca ejecuta código nativo: lee el ELF como datos y calcula el efecto de cada instrucción sobre un estado
virtual (32 registros en un `Int32Array` y la memoria en páginas de 4 KiB).

## Piezas

| Fichero | Responsabilidad |
|---|---|
| `memory.ts` | Memoria paginada con permisos R/W/X por página; `MemFault` para accesos ilegales. |
| `decode.ts` | Decodificador completo (mnemónico, formato, campos, inmediato). Lo usan el desensamblado y la traza. |
| `cpu.ts` | Ejecución de RV32I+M, traps, traza por instrucción (`StepInfo`). |
| `alu.ts` | `mulh*`, `div*`, `rem*` con la semántica exacta de RISC-V (división por cero, `INT_MIN / -1`). |
| `layout.ts` | `MemoryLayout`: única fuente de verdad del mapa de memoria (sección 4.3). Explica los fallos de acceso. |
| `elf.ts` | Cargador ELF32 RISC-V. |
| `syscalls.ts` | Lista blanca de `ecall`: 63 `read`, 64 `write`, 93 `exit`, 214 `brk`. Cualquier otra detiene la ejecución con una explicación. |
| `machine.ts` | `Machine`: CPU + memoria + syscalls + stdin/stdout. |
| `csr.ts` | Subconjunto de modo máquina, **solo para riscv-tests**. |

## Decisiones de comportamiento

- **Accesos desalineados:** generan trap con explicación (igual que Spike sin `--misaligned`). Solo el harness de
  riscv-tests los permite, porque `rv32ui-p-ma_data` lo exige.
- **División:** nunca lanza excepción. `x/0 = -1`, `x%0 = x`, `INT_MIN/-1 = INT_MIN`.
- **`fence`:** no-op. **`fence.i`:** no-op solo en el harness; en programas de usuario es instrucción ilegal.
- **`ebreak`:** detiene la ejecución con un trap `breakpoint`.
- **Segmentos W+X:** el cargador los rechaza.
- **Syscalls:** `write` a un fd distinto de 1/2 devuelve `-EBADF`; un buffer ilegible devuelve `-EFAULT`;
  `read` sin datos pausa la máquina (`waiting-input`) y reintenta el `ecall` cuando llega la entrada.
  Cada byte de stdin consumido se registra con el paso en que se leyó (`inputLog`).
- **`brk`:** semántica de Linux (devuelve el nuevo break o el anterior si se rechaza); el heap solo crece hasta
  `heapLimit`; al reducirlo, la memoria liberada vuelve a leerse como cero.

## Cómo funciona el harness de riscv-tests

`Machine.loadForRiscvTests(elf)` crea un modo de prueba **distinto** del de los programas de usuario:

1. **Carga:** cada segmento `PT_LOAD` se mapea con permisos RWX en su propia dirección (los tests se enlazan en
   `0x80000000`), con accesos desalineados permitidos y sin el mapa de 16 MiB.
2. **Modo máquina:** arranca en modo M con un `CsrFile`. Implementa `mstatus` (MIE, MPIE, MPP), `mtvec`, `mepc`,
   `mcause`, `mtval`, `mscratch`, `misa` y `mhartid`. `satp`, `medeleg`, `mideleg`, `mie`, `pmpcfg0`, `pmpaddr0` y
   `mnstatus` se leen como cero y se ignoran al escribir. Cualquier otro CSR provoca una excepción de instrucción
   ilegal, que el entorno `p` tolera por diseño (instala `mtvec` antes de cada escritura dudosa).
3. **Privilegios:** M y U. `mret` restaura el modo desde `MPP`; el entorno baja a modo usuario para ejecutar el test.
4. **Excepciones:** se vectorizan de forma arquitectónica (`mepc`, `mcause`, `mtval`, salto a `mtvec`).
   `ecall` genera causa 8 desde usuario y 11 desde máquina.
5. **Éxito o fallo:** el test termina con `ecall`, el manejador del entorno escribe en el símbolo `tohost`
   (`RVTEST_PASS` → 1; `RVTEST_FAIL` → `(subtest << 1) | 1`). El harness ejecuta paso a paso y lee `tohost` tras
   cada instrucción: `1` es éxito, cualquier otro valor identifica el subtest que falló.

Los ELF se construyen con `tools/riscv-tests/build.sh` (Clang nativo del mismo LLVM) en `build-out/riscv-tests`.
El test **falla**, no se omite, si faltan.

Nada de esto es alcanzable desde un ELF de usuario: `Machine.load` no crea `CsrFile`, y el verificador del toolchain
rechaza las instrucciones CSR antes de ejecutar.
