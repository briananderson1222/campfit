import styles from './foothills.module.css';

function Pine({ x, y, size }: { x: number; y: number; size: number }) {
  return (
    <path
      transform={`translate(${x} ${y}) scale(${size})`}
      fill="var(--trees)"
      d="M-2 0v-10l-14 2 11-20-7 2 8-17-5 2 9-23 9 23-5-2 8 17-7-2 11 20-14-2V0Z"
    />
  );
}

// The ridgeline stretches with the page. The cabin retains its proportions.
export function Foothills() {
  return (
    <div className={styles.scene} aria-hidden="true">
      <svg className={styles.peaks} viewBox="0 0 1024 150" preserveAspectRatio="none">
        <path
          fill="var(--far)"
          d="M0 79 52 48 107 86 135 76 205 119 302 108 380 123 542 103 595 78 625 91 699 31 745 61 775 51 860 95 942 38 982 53 1024 18V150H0Z"
        />
        <path
          fill="var(--peak)"
          d="m17 69 35-21 32 22-24-8-6 4-9-6ZM666 58l33-27 33 22-22-7-12 6-5-7ZM909 61l33-23 30 11-24-1-9 6-6-3Z"
        />
      </svg>
      <svg className={styles.ridge} viewBox="0 0 1024 150" preserveAspectRatio="none">
        <path fill="var(--ridge)" d="M0 94Q45 77 142 115T429 131Q581 125 713 72T948 85L1024 58V150H0Z" />
        <path fill="var(--hill)" d="M0 105Q165 161 355 135T685 116Q865 115 1024 70V150H0Z" />
      </svg>
      <svg className={styles.lodge} viewBox="0 0 300 154">
        <circle cx="187" cy="43" r="33" fill="var(--sun)" opacity=".18" />
        <circle cx="187" cy="43" r="25" fill="var(--sun)" />
        <path d="M70 105 140 49 173 77 222 41 345 154H0Z" fill="var(--ridge)" />
        <path d="m118 67 22-18 20 17-14-6-7 5-3-7Zm79-8 25-18 28 21-17-7-8 6-9-9Z" fill="var(--peak)" />
        <path d="M0 154Q57 121 110 110Q261 65 376 154Z" fill="var(--hill)" />
        <g fill="none" stroke="var(--trees)" strokeWidth="2" strokeLinecap="round">
          <path d="M121 27q5-1 8 4 2-6 8-7m-30 15q4-1 6 2 1-4 6-5" />
        </g>
        <Pine x={119} y={114} size={0.78} />
        <Pine x={99} y={124} size={0.63} />
        <Pine x={251} y={108} size={1.15} />
        <Pine x={276} y={112} size={0.8} />
        <path fill="#945235" d="M152 96h73v26h-73Z" />
        <path fill="#d7874c" d="M142 97 164 74 186 97v29h-44Z" />
        <path fill="#783f28" d="M198 66h8v16h-8Z" />
        <path fill="#b74832" d="M164 71h43l25 29h-44Z" />
        <path fill="none" stroke="#fee0a8" strokeWidth="4" strokeLinejoin="round" d="m136 101 28-30 26 30" />
        <path fill="var(--trees)" d="M157 126v-20h13v20Z" />
        <path fill="#ffe29d" d="M160 91h7v8h-7Zm34 14h9v10h-9Zm16 0h9v10h-9Z" />
        <path fill="var(--trees)" d="M46 154Q67 109 148 119C241 130 241 74 384 154Z" />
        <Pine x={239} y={132} size={0.92} />
        <Pine x={78} y={143} size={0.95} />
      </svg>
      <svg viewBox="0 0 1024 150" preserveAspectRatio="none">
        <path fill="var(--meadow)" d="M0 129Q140 150 392 137T767 135Q929 148 1024 123V150H0Z" />
      </svg>
    </div>
  );
}
