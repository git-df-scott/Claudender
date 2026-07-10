import BoundaryDemo from './BoundaryDemo';
import CopyButton from './CopyButton';
import { INSTALL, REPO_URL, RULES, TOOLS } from '../lib/content';

export default function Page() {
  return (
    <>
      <header className="topbar">
        <div className="wrap topbar__inner">
          <a className="brand" href="#top">
            <span className="brand__mark" aria-hidden />
            claudender
          </a>
          <nav className="topbar__links">
            <a className="named" href="#problem">
              Why
            </a>
            <a className="named" href="#tools">
              Tools
            </a>
            <a className="named" href="#rules">
              Boundary logic
            </a>
            <a href="#install">Install</a>
            <a href={REPO_URL} target="_blank" rel="noreferrer">
              GitHub<span className="ghost"> ↗</span>
            </a>
          </nav>
        </div>
      </header>

      <main id="top">
        {/* HERO — the thesis is the interactive boundary. */}
        <section className="hero">
          <div className="wrap hero__grid">
            <div>
              <p className="eyebrow">MCP server for Claude</p>
              <h1>
                Your trip isn&rsquo;t over.
                <br />
                Claude <span className="turn">thinks it is.</span>
              </h1>
              <p className="hero__sub">
                Chat memory blurs the dates that matter. Claudender gives Claude a persistent,
                structured store for date-bound facts — so &ldquo;is it over yet?&rdquo; is
                arithmetic, not a hunch.
              </p>
              <div className="hero__cta">
                <a className="btn btn--primary" href="#install">
                  Add to Claude
                </a>
                <a className="btn btn--ghost" href={REPO_URL} target="_blank" rel="noreferrer">
                  View source ↗
                </a>
              </div>
            </div>
            <BoundaryDemo />
          </div>
        </section>

        {/* PROBLEM — the concrete failure, before / after. */}
        <section id="problem" className="band">
          <div className="wrap">
            <div className="band__head">
              <p className="eyebrow">The off-by-one that matters</p>
              <h2>A summarized memory keeps the gist and loses the boundary.</h2>
              <p>
                When a conversation is compressed, &ldquo;back on the 12th&rdquo; becomes &ldquo;back
                around then.&rdquo; The end date is inclusive — the last day still counts — and that
                is exactly the day guesswork drops.
              </p>
            </div>
            <div className="compare">
              <div className="card quote quote--bad">
                <div className="quote__who">
                  Claude, from memory
                  <span className="quote__tag">guessed</span>
                </div>
                <p className="quote__body">
                  &ldquo;You got back from Japan a couple of days ago, so <span className="strike">you&rsquo;re home now</span> —
                  want me to schedule that call for this afternoon?&rdquo;
                </p>
                <p className="quote__foot">
                  It&rsquo;s the 12th. The trip ends the 12th. Claude is booking over the last day of
                  the trip.
                </p>
              </div>
              <div className="card quote quote--good">
                <div className="quote__who">
                  Claude, with Claudender
                  <span className="quote__tag">resolved</span>
                </div>
                <p className="quote__body">
                  &ldquo;You&rsquo;re still in Japan today — the trip runs through the 12th. I&rsquo;ll hold
                  the call until you&rsquo;re back tomorrow.&rdquo;
                </p>
                <p className="quote__foot">
                  <span className="mono">resolve_fact_status</span> returns <span className="mono">active</span>: the 12th is
                  within the range, boundary inclusive.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* TOOLS — a register of the six precise tools. */}
        <section id="tools" className="band">
          <div className="wrap">
            <div className="band__head">
              <p className="eyebrow">Six tools, on purpose narrow</p>
              <h2>Not a notes app. A ledger of facts with dates.</h2>
              <p>
                Each tool&rsquo;s description is written to make Claude reach for it on its own — record
                on any date-bound statement, query before answering any schedule question.
              </p>
            </div>
            <div className="register">
              {TOOLS.map((t, i) => (
                <article className="tool" key={t.name}>
                  <span className="tool__idx">{String(i + 1).padStart(2, '0')}</span>
                  <div>
                    <span className="tool__line">{t.line}</span>
                    <span className="tool__name">{t.name}</span>
                  </div>
                  <p className="tool__detail">{t.detail}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* RULES — the boundary matrix, computed in code. */}
        <section id="rules" className="band">
          <div className="wrap">
            <div className="band__head">
              <p className="eyebrow">Boundary logic</p>
              <h2>The rules live in code, not in the prompt.</h2>
              <p>
                Comparisons use zero-padded ISO strings; day counts use UTC midnights, so a
                daylight-saving jump never shifts a date by one. Every check takes an explicit
                reference day — ask &ldquo;was this active last Tuesday?&rdquo; and get a real answer.
              </p>
            </div>
            <div className="rules">
              {RULES.map((r) => (
                <div className="card rule" key={r.bounds + r.types}>
                  <span className="rule__bounds">{r.bounds}</span>
                  <span className="rule__types">{r.types}</span>
                  <p className="rule__text">{r.rule}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* INSTALL */}
        <section id="install" className="band">
          <div className="wrap">
            <div className="band__head">
              <p className="eyebrow">Install</p>
              <h2>Point Claude at the built server.</h2>
              <p>
                Clone the repo, <span className="mono">npm install &amp;&amp; npm run build</span>, then register the stdio
                server. It writes one SQLite file at <span className="mono">~/.claudender/claudender.db</span>.
              </p>
            </div>
            <div className="install">
              <div className="card snippet">
                <div className="snippet__head">
                  <span className="snippet__label">Claude Desktop · config</span>
                  <CopyButton text={INSTALL.desktop} />
                </div>
                <pre>
                  <code>{INSTALL.desktop}</code>
                </pre>
              </div>
              <div className="card snippet">
                <div className="snippet__head">
                  <span className="snippet__label">Claude Code · one line</span>
                  <CopyButton text={INSTALL.code} />
                </div>
                <pre>
                  <code>{INSTALL.code}</code>
                </pre>
              </div>
            </div>
            <p className="install__foot">
              Requires Node 20+. Full setup, the schema, and the design notes are in the{' '}
              <a href={REPO_URL} target="_blank" rel="noreferrer">
                README and DESIGN_DECISIONS
              </a>
              .
            </p>
          </div>
        </section>

        {/* CLOSER */}
        <section className="closer">
          <div className="wrap">
            <h2>Stop guessing at the calendar.</h2>
            <p>Give Claude a memory that knows exactly which day it is — and which day the trip ends.</p>
            <div className="hero__cta" style={{ justifyContent: 'center' }}>
              <a className="btn btn--primary" href="#install">
                Add to Claude
              </a>
              <a className="btn btn--ghost" href={REPO_URL} target="_blank" rel="noreferrer">
                git-df-scott/claudender ↗
              </a>
            </div>
          </div>
        </section>
      </main>

      <footer className="footer">
        <div className="wrap footer__inner">
          <span>Claudender — date-bound fact memory over MCP</span>
          <a href={REPO_URL} target="_blank" rel="noreferrer">
            github.com/git-df-scott/claudender
          </a>
        </div>
      </footer>
    </>
  );
}
