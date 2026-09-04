import { defineConfig } from 'vite';

// Auf GitHub Pages liegt die Seite unter /<repo>/. Uebergeben wird nur der
// Repo-Name, nicht der fertige Pfad - Git Bash unter Windows verbiegt sonst
// einen fuehrenden Schraegstrich zu einem Windows-Pfad.
export default defineConfig({
  base: process.env.REPO_NAME ? `/${process.env.REPO_NAME}/` : '/',
  // strictPort: lieber lautstark scheitern als still auf einen anderen Port
  // ausweichen - die Startdatei oeffnet den Browser fest auf 5180.
  server: { port: 5180, strictPort: true, open: false },
  build: { target: 'es2022' },
  test: { include: ['tests/**/*.test.ts'], environment: 'node' },
} as any);
