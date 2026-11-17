/* Each segment is page-aligned (4 KiB) so permissions never share a page. */
OUTPUT_ARCH(riscv)
ENTRY(_start)
__stack_top = 0x01000000 - 16;
SECTIONS
{
  . = 0x00010000;
  .text : ALIGN(4096) { *(.text.start) *(.text .text.*) } 
  . = ALIGN(4096);
  .rodata : ALIGN(4096) { *(.rodata .rodata.* .srodata .srodata.*) *(.eh_frame) }
  . = ALIGN(4096);
  .data : ALIGN(4096) {
    *(.data .data.*)
    __global_pointer$ = . + 0x800;
    *(.sdata .sdata.*)
  }
  .bss : ALIGN(4) {
    __bss_start = .;
    *(.sbss .sbss.*) *(.bss .bss.*) *(COMMON)
    . = ALIGN(4);
    __bss_end = .;
  }
  . = ALIGN(4096);
  __heap_start = .;
  /DISCARD/ : { *(.comment) }
}
