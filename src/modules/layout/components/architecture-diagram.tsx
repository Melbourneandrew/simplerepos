export function ArchitectureDiagram() {
  return (
    <figure className="architecture">
      <svg
        viewBox="0 0 280 220"
        role="img"
        aria-labelledby="about-architecture-title"
        aria-describedby="about-architecture-description"
      >
        <title id="about-architecture-title">Simple Repos architecture</title>
        <desc id="about-architecture-description">
          The Browser / Git client connects to Next.js + OpenNext on Cloudflare Workers. The Worker
          connects to D1 for identity, ownership, sessions and credential digests, and to Artifacts
          for Git objects and refs.
        </desc>
        <g className="architecture-nodes">
          <rect x="39" y="1" width="202" height="38" rx="4" />
          <rect x="39" y="63" width="202" height="50" rx="4" />
          <rect x="1" y="141" width="160" height="78" rx="4" />
          <rect x="169" y="141" width="110" height="78" rx="4" />
        </g>
        <g className="architecture-connectors">
          <path d="M140 39v24m-4-5 4 5 4-5" />
          <path d="M140 113v14M81 141v-14h143v14m-147-5 4 5 4-5m135 0 4 5 4-5" />
        </g>
        <g className="architecture-labels">
          <text x="140" y="25">
            Browser / Git client
          </text>
          <text x="140" y="84">
            Next.js + OpenNext
            <tspan x="140" y="102">
              {" "}
              on Cloudflare Workers
            </tspan>
          </text>
          <text x="81" y="161">
            D1
          </text>
          <text x="224" y="161">
            Artifacts
          </text>
        </g>
        <g className="architecture-details">
          <text x="81" y="178">
            Identity, ownership,
            <tspan x="81" y="194">
              {" "}
              sessions and
            </tspan>
            <tspan x="81" y="210">
              {" "}
              credential digests
            </tspan>
          </text>
          <text x="224" y="178">
            Git objects
            <tspan x="224" y="194">
              {" "}
              and refs
            </tspan>
          </text>
        </g>
      </svg>
    </figure>
  );
}
