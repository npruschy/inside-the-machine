import { Dialog } from "./Dialog";
import { type ReactNode } from "react";
import { Icon } from "./Icon";
import { set, useApp } from "./store";

export const OWNER = "Noah Pruschy";
export const YEAR = 2026;
const UPDATED = "23 October 2026";

export type LegalPage = "privacy" | "terms" | "licenses" | "copyright";
const PAGES: { id: LegalPage; label: string }[] = [
  { id: "privacy", label: "Privacy and storage" },
  { id: "terms", label: "Terms of use" },
  { id: "licenses", label: "Third-party licenses" },
  { id: "copyright", label: "Copyright" },
];

const Privacy = () => (
  <>
    <h3>In short</h3>
    <p>Inside the Machine does not collect, send or sell your personal data. There are no accounts, no analytics, no advertising and no cookies. The C code you write is compiled and run <b>inside your own browser</b>: it never leaves your device.</p>
    <h3>What is stored on your device</h3>
    <ul>
      <li><b>Preferences</b> (in the browser's localStorage): your level, the width of the code panel, whether the code panel is hidden, and the Narrate and leave-warning settings. They contain nothing about who you are and nothing about your code.</li>
      <li><b>The compiler and the app files</b> (in the browser's Cache Storage and a service worker): about 90 MB the first time, kept so that the app starts faster and works without a connection.</li>
      <li><b>Your code and your progress are not saved.</b> Closing or reloading the page starts again from the beginning. The browser warns you before you leave with work in progress.</li>
    </ul>
    <p>You can remove all of this at any time from your browser's settings (clear site data). Nothing else is stored.</p>
    <h3>Servers and hosting</h3>
    <p>The files of the app are delivered by a hosting provider or content delivery network. Like any web server, it may keep standard technical logs (such as your IP address, the time and the page requested). The author does not use that information to identify you and does not receive any other data from your use of the app.</p>
    <h3>No third parties</h3>
    <p>The app loads nothing from other websites: no external fonts, scripts, trackers or embedded content.</p>
    <h3>Children</h3>
    <p>The app is an educational tool for all ages. Because it collects no personal data, there is nothing to collect from children either.</p>
    <h3>Changes</h3>
    <p>If this policy changes, the new version will be published here with its date. Last updated: {UPDATED}.</p>
  </>
);

const Terms = () => (
  <>
    <h3>1. Acceptance</h3>
    <p>By using Inside the Machine (the "Service") you accept these terms. If you do not accept them, do not use the Service.</p>
    <h3>2. What the Service is</h3>
    <p>An educational tool that shows how C code is compiled and executed. The processor and the compiler views are <b>simplified teaching models</b>; explanations may contain mistakes or omissions. It is not professional, engineering, security or any other kind of advice, and it must not be relied on for anything where errors could cause harm.</p>
    <h3>3. Ownership and intellectual property: all rights reserved</h3>
    <p>© {YEAR} {OWNER}. All rights reserved. The Service, its source code, design, interface and interaction design, 3D scenes and layouts, texts, explanations, examples, names and logo are the exclusive property of {OWNER} and are protected by copyright and other laws.</p>
    <p>You are granted only a limited, personal, non-exclusive, non-transferable, revocable permission to use the Service in a web browser for your own non-commercial learning. Without the prior written permission of {OWNER} you may not: copy, reproduce, modify, translate, adapt, publish, distribute, sublicense, sell, rent or host the Service or any part of it, or make derivative works from it; scrape, mirror or systematically download it; use it or any part of it to build or train another product or a machine-learning model; present it as your own; or remove or alter any copyright notice. Reverse engineering is not permitted except where the law allows it despite this restriction.</p>
    <p>Third-party components included in the Service keep their own licenses (see <i>Third-party licenses</i>). Nothing in these terms limits the rights those licenses give you over those components.</p>
    <p>{OWNER} will protect these rights and may take any action available under the applicable law against copying or other unauthorized use.</p>
    <h3>4. Your code</h3>
    <p>You keep every right in the code you write. It runs only on your device and is never sent to the author. You are responsible for the code you write and run.</p>
    <h3>5. Acceptable use</h3>
    <p>Do not try to disrupt, overload, probe or bypass the Service or its hosting, and do not use it for anything unlawful.</p>
    <h3>6. No warranty</h3>
    <p>The Service is provided <b>"as is" and "as available"</b>, without warranty of any kind, express or implied, including accuracy, completeness, fitness for a particular purpose, non-infringement, availability or freedom from errors and interruptions. It may change or be withdrawn at any time without notice.</p>
    <h3>7. No responsibility</h3>
    <p>To the fullest extent permitted by applicable law, {OWNER} accepts no responsibility and no liability whatsoever for anything that happens in, through or because of the Service or its use or unavailability, including any loss or damage of any kind, direct or indirect: lost work or data (your code and progress are not saved), errors or omissions in the explanations or in the models, problems with your browser, device or connection, content or services of third parties, interruptions or withdrawal of the Service, and any decision you make based on it. You use the Service entirely at your own risk.</p>
    <p>Nothing in these terms excludes or limits liability that cannot be excluded or limited by law.</p>
    <h3>8. Changes</h3>
    <p>These terms may be updated; the version published here, with its date, applies. Continuing to use the Service after a change means you accept the new terms. Last updated: {UPDATED}.</p>
  </>
);

const Licenses = () => (
  <>
    <p>Inside the Machine is built on excellent open-source software. Each component belongs to its authors and is used under its own license; none of it is covered by the "all rights reserved" notice of this application.</p>
    <h3>Compiler and C library</h3>
    <ul>
      <li><b>LLVM, Clang and LLD</b> (compiled to WebAssembly, YoWASP fork): Apache License 2.0 with LLVM Exceptions. © the LLVM Project contributors.</li>
      <li><b>wasi-libc and wasi-sdk:</b> Apache-2.0 with LLVM Exceptions, MIT and BSD-style licenses.</li>
      <li><b>picolibc</b> (the C standard library of the programs you compile): mainly BSD-3-Clause and MIT. © Keith Packard and its contributors.</li>
    </ul>
    <h3>Libraries in the web app</h3>
    <ul>
      <li><b>React</b> and <b>React DOM</b> (MIT), <b>zustand</b> (MIT), <b>three.js</b> (MIT), <b>React Three Fiber</b> (MIT).</li>
      <li><b>CodeMirror 6</b> and its language packages (MIT), <b>Lezer</b> (MIT).</li>
      <li><b>browser_wasi_shim</b> (MIT or Apache-2.0), <b>ieee754</b> (BSD-3-Clause), <b>Babel runtime</b> (MIT) and the other dependencies listed in the full file.</li>
    </ul>
    <p><a href="third-party-notices.txt" target="_blank" rel="noopener">Read the complete notices and license texts (text file)</a></p>
    <p className="muted small">Full license texts of the compiler and the C libraries: <a href="licenses/llvm-LICENSE.txt" target="_blank" rel="noopener">LLVM</a>, <a href="licenses/picolibc-COPYING.txt" target="_blank" rel="noopener">picolibc</a>, <a href="licenses/wasi-libc-LICENSE-MIT.txt" target="_blank" rel="noopener">wasi-libc</a>, <a href="licenses/musl-COPYRIGHT.txt" target="_blank" rel="noopener">musl</a>, <a href="licenses/cloudlibc-LICENSE.txt" target="_blank" rel="noopener">cloudlibc</a>.</p>
    <h3>Trademarks</h3>
    <p>RISC-V is a registered trademark of RISC-V International. LLVM and Clang belong to the LLVM Foundation and its contributors. WebAssembly is a trademark of the W3C. Inside the Machine is an independent project, not affiliated with or endorsed by any of them.</p>
  </>
);

const Copyright = () => (
  <>
    <p><b>© {YEAR} {OWNER}. All rights reserved.</b></p>
    <p>Inside the Machine, its source code, design, interface, 3D visualizations, texts, explanations and examples are the exclusive property of {OWNER}. No part of it may be copied, reproduced, modified, distributed, hosted or used to create other works or to train other systems without the prior written permission of the owner.</p>
    <p>Unauthorized copying or use will be pursued under the applicable copyright laws.</p>
    <p>The third-party software included in the Service is not covered by this notice; see <i>Third-party licenses</i>.</p>
  </>
);

const BODY: Record<LegalPage, () => ReactNode> = { privacy: Privacy, terms: Terms, licenses: Licenses, copyright: Copyright };

/** The privacy policy, terms of use, third-party licenses and copyright notice, in one dialog that opens from any footer link. */
export function LegalDialog() {
  const page = useApp((s) => s.legal);
  if (!page) return null;
  const Body = BODY[page];
  return (
    <Dialog className="legal-backdrop" dismiss={() => set({ legal: null })} clickOutside aria-label="Legal information">
      <div className="legal">
        <header>
          <nav aria-label="Legal pages">
            {PAGES.map((p) => <button key={p.id} type="button" className={p.id === page ? "on" : ""} onClick={() => set({ legal: p.id })}>{p.label}</button>)}
          </nav>
          <button type="button" className="btn icon-btn" aria-label="Close" onClick={() => set({ legal: null })}><Icon name="x" size={15} /></button>
        </header>
        <div className="legal-body"><Body /></div>
        <footer>© {YEAR} {OWNER}. All rights reserved.</footer>
      </div>
    </Dialog>
  );
}

/** The line of links and the copyright notice shown at the bottom of the intro page. */
export function LegalFooter() {
  return (
    <footer className="landing-foot">
      <p className="foot-links">
        <button type="button" onClick={() => set({ legal: "privacy" })}>Privacy and storage</button>
        <button type="button" onClick={() => set({ legal: "terms" })}>Terms of use</button>
        <button type="button" onClick={() => set({ legal: "licenses" })}>Third-party licenses</button>
        <button type="button" onClick={() => set({ legal: "copyright" })}>Copyright</button>
      </p>
      <p className="foot-copy">© {YEAR} {OWNER}. All rights reserved. Inside the Machine and everything in it is protected by copyright; copying or reusing it without written permission is not allowed.</p>
      <p className="foot-fine">An educational tool provided "as is", with no warranty. The author accepts no responsibility for anything that happens in or because of the use of this website (see the Terms of use). RISC-V, LLVM and the other names mentioned belong to their owners; this project is independent of them.</p>
    </footer>
  );
}
