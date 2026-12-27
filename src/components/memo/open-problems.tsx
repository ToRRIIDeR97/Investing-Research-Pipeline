import { plainProse } from "@/lib/research/reporting/display";
import type { ResearchMemo } from "@/lib/research/reporting/research-memo";
import styles from "./article.module.css";

export function OpenProblems({ problems }: { problems: ResearchMemo["openProblems"] }) {
  return <section className={styles.problems} aria-labelledby="open-problems">
    <h3 id="open-problems">{problems.length === 1 ? "1 open problem" : `${problems.length} open problems`}</h3>
    <p>The automatic review could not clear these, so read the report with them in mind.</p>
    <ul>{problems.map((problem, i) => <li key={i}>{problem.chapter ? <b>{problem.chapter}: </b> : null}{plainProse(problem.issue)}</li>)}</ul>
  </section>;
}
