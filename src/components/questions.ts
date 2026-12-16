export type Material = { title: string; topic: string; url: string; text: string };
export type Question = {
  topic: string;
  source: Material;
  term: string;
  prompt: string;
  explanation: string;
  options: string[];
};
export function generate(items: Material[]) {
  const pool: Question[] = [];
  for (const source of items) {
    if (!/^https?:\/\//i.test(source.url)) continue;
    for (const raw of source.text.split(/(?<=[.!?])\s+|\n/)) {
      const line = raw.trim();
      if (
        line.length < 28 ||
        line.length > 320 ||
        /https?:|@|срок сдачи|попыток|доступно с/i.test(line)
      )
        continue;
      const definition = line.match(
        /^([\p{L}\d][\p{L}\d +./#-]{1,39}?)\s+(?:[—–-]|это)\s+(.{18,})/u,
      );
      const words = line.match(/[\p{L}][\p{L}\d-]{3,}/gu) ?? [];
      const keyword = words
        .slice(1)
        .filter(
          (w) =>
            !/^([Пп]рактическ|[Зз]адани|[Нн]еобходимо|[Сс]ледующ|[Вв]ыполн|[Ии]спользу|[Кк]отор)/u.test(
              w,
            ),
        )
        .sort((a, b) => b.length - a.length)[0];
      const term = definition?.[1] ?? keyword;
      if (
        !term ||
        pool.some((q) => q.topic === source.topic && q.term.toLowerCase() === term.toLowerCase())
      )
        continue;
      const prompt = definition
        ? 'Какое понятие соответствует определению? ' + definition[2]
        : 'Восстановите пропуск по материалу. ' + line.replaceAll(term, '_____');
      pool.push({ topic: source.topic, source, term, prompt, explanation: line, options: [] });
      if (pool.filter((q) => q.source === source).length >= 6) break;
    }
  }
  for (const q of pool) {
    const candidates = pool
      .filter(
        (x) =>
          x.topic === q.topic && x !== q && !q.prompt.toLowerCase().includes(x.term.toLowerCase()),
      )
      .map((x) => x.term);
    if (candidates.length > 0) {
      const options = [q.term, ...candidates.slice(0, 3)];
      for (let i = options.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [options[i], options[j]] = [options[j], options[i]];
      }
      q.options = options;
    }
  }
  return pool;
}
