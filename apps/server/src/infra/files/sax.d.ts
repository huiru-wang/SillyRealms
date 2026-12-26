declare module 'sax' {
  interface Parser {
    onerror: (error: Error) => void;
    ondoctype: (text: string) => void;
    onprocessinginstruction: (instruction: unknown) => void;
    onopentag: (tag: { name: string; attributes: Record<string, string> }) => void;
    onclosetag: (name: string) => void;
    write(source: string): Parser;
    close(): void;
  }
  export function parser(strict: true, options: { strictEntities: true }): Parser;
}
