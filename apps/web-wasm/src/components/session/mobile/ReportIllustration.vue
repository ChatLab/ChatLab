<script setup lang="ts">
defineProps<{ scene: 'symbols' | 'sunset' | 'moon' | 'dawn' | 'signs' | 'photos' }>()
</script>

<template>
  <svg v-if="scene === 'symbols'" width="0" height="0" aria-hidden="true">
    <defs>
      <symbol id="cl-brand" viewBox="0 0 30 30">
        <g fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">
          <path d="M23 6.4A11.2 11.2 0 0 0 4.4 18.5L3 26l7.6-1.1A11.2 11.2 0 0 0 26.2 14" />
          <path d="M11.5 12.5v3M18 12.5v3" />
        </g>
        <circle cx="26" cy="9" r="1.6" fill="currentColor" />
      </symbol>
      <symbol id="cl-pine" viewBox="0 0 30 76">
        <path
          fill="currentColor"
          d="M15 0 8 23l4-2L4 38l6-2L2 52l6-2L0 66l13-2v12h4V64l13 2-8-16 6 2-8-16 6 2-8-17 4 2z"
        />
      </symbol>
      <symbol id="cl-spark" viewBox="0 0 16 16">
        <path
          fill="currentColor"
          d="M8 0C9.2 6.5 9.5 6.8 16 8c-6.5 1.2-6.8 1.5-8 8C6.8 9.5 6.5 9.2 0 8 6.5 6.8 6.8 6.5 8 0Z"
        />
      </symbol>
      <symbol id="cl-face" viewBox="0 0 60 60">
        <path d="M12 43C-2 25 10 5 30 5c16 0 25 9 25 23S43 54 25 50L8 55Z" fill="currentColor" />
        <g fill="var(--cl-charcoal)">
          <ellipse cx="25" cy="28" rx="2.1" ry="3.8" />
          <ellipse cx="39" cy="28" rx="2.1" ry="3.8" />
        </g>
        <g fill="var(--cl-rouge)" opacity=".48">
          <ellipse cx="18" cy="34" rx="4" ry="2.2" />
          <ellipse cx="46" cy="34" rx="4" ry="2.2" />
        </g>
      </symbol>
    </defs>
  </svg>
  <svg v-else-if="scene === 'sunset'" viewBox="0 0 390 327" aria-hidden="true">
    <defs>
      <linearGradient id="cl-sunset" x1="0" y1="0" x2="0" y2="1">
        <stop stop-color="var(--cl-peach)" />
        <stop offset=".35" stop-color="var(--cl-gold)" />
        <stop offset=".7" stop-color="var(--cl-salmon)" />
      </linearGradient>
      <linearGradient id="cl-hill" x2="0" y2="1">
        <stop stop-color="var(--cl-iris)" />
        <stop offset="1" stop-color="var(--cl-ocean)" />
      </linearGradient>
      <linearGradient id="cl-near" x2="0" y2="1">
        <stop stop-color="var(--cl-indigo)" />
        <stop offset=".91" stop-color="var(--cl-night)" />
      </linearGradient>
    </defs>
    <path d="M0 0h390v327H0z" fill="url(#cl-sunset)" />
    <g fill="var(--cl-sun)">
      <circle cx="287" cy="104" r="94" opacity=".17" />
      <circle cx="287" cy="104" r="74" opacity=".34" />
      <circle cx="287" cy="104" r="57" />
      <path
        d="M-21 69q19-12 47-9c12-18 26-16 36-1q30-6 44 7l36 3zm351 14c7-7 19-7 29-8 6-13 19-17 34-16v24zm-192 3q26-15 42-5l31 5z"
        opacity=".74"
      />
    </g>
    <path
      d="M116 49q6-2 9 2 1-5 7-7m14-12q8 0 11 5 4-7 11-7m-3 31q5-3 8 0 2-5 7-5"
      stroke="var(--cl-plum)"
      fill="none"
      stroke-linecap="round"
      stroke-width="1.7"
    />
    <path d="M0 115 44 84l40 25 13-4 58 36 68-39 11 3 18-13 60 34 57-43 21 10v136H0Z" fill="var(--cl-salmon)" />
    <path
      d="m208 111 15-9 11 3 18-13 37 21-36-11-3 5-14-1-12 11 1-10zM23 99l21-15 40 25-31-9-8-8z"
      fill="var(--cl-peach)"
      opacity=".94"
    />
    <path d="m0 89 59 30 40 36 51-4 23-7 39 15 53-39 16-3 39-34 70 61v136H0Z" fill="var(--cl-mauve)" />
    <path d="m251 132 14-12 16-3 39-34 36 32-25-11-3 8-13-16-15 24-5-2-20 16 2-9z" fill="var(--cl-peach)" />
    <path d="m0 138 35-17 36 15 77 41 51 3 38 17 82-47 71-34v163H0Z" fill="url(#cl-hill)" />
    <g color="var(--cl-ocean)">
      <use href="#cl-pine" x="309" y="141" width="16" height="42" />
      <use href="#cl-pine" x="323" y="127" width="20" height="53" />
      <use href="#cl-pine" x="335" y="131" width="19" height="48" />
      <use href="#cl-pine" x="370" y="87" width="35" height="90" />
      <use href="#cl-pine" x="354" y="110" width="22" height="66" />
      <path fill="currentColor" d="M155 253q57-65 235-111v146H144Z" />
    </g>
    <g color="var(--cl-indigo)">
      <use href="#cl-pine" x="-25" y="44" width="54" height="138" />
      <use href="#cl-pine" x="21" y="94" width="33" height="86" />
      <use href="#cl-pine" x="45" y="120" width="23" height="64" />
    </g>
    <path d="M0 161c42 3 69 18 119 29 69 14 74-2 133 25 66 31 90-31 138-49v161H0Z" fill="url(#cl-near)" />
    <path d="M0 161q46 3 108 19c32 9 62 3 110 20l42 19-58-10-36-13-75-10Z" fill="var(--cl-iris)" />
    <g fill="none" stroke-linecap="round">
      <path
        d="m118 165-6 15-9 1m30-13 14 18 7-2m44 1-1 12-4 2m16-11 10 15 6-1"
        stroke="var(--cl-charcoal)"
        stroke-width="6"
      />
      <path d="m236 166-9 45m-63-59 1 46" stroke="var(--cl-charcoal)" stroke-width="2.7" />
      <path d="m148 150 15 10m55 17 14 1" stroke="var(--cl-charcoal)" stroke-width="5" />
    </g>
    <g transform="translate(82 103) rotate(-7 42 40)">
      <rect x="0" y="26" width="29" height="35" rx="10" fill="var(--cl-rouge)" />
      <path d="M1 38h15l6 14H1Z" fill="var(--cl-cherry)" />
      <use href="#cl-face" x="8" y="2" width="72" height="73" color="var(--cl-porcelain)" />
      <path d="M18 19Q24-3 44 3q13 1 19 14l16 5-62 2Z" fill="var(--cl-rouge)" />
      <path d="M44 3q12 0 19 14H42Z" fill="var(--cl-cherry)" />
      <path d="M41 17h32q5 2 6 5H39Z" fill="var(--cl-rouge)" />
      <path d="M6 35q6-19 19-13" stroke="var(--cl-cherry)" stroke-width="4" fill="none" />
    </g>
    <g transform="translate(171 139) rotate(4 32 31)">
      <rect x="2" y="18" width="22" height="30" rx="8" fill="var(--cl-aqua)" />
      <use href="#cl-face" x="6" width="57" height="57" color="var(--cl-lemon)" />
      <path d="M14 13C15-7 49-8 52 13Z" fill="var(--cl-blue)" />
      <rect x="11" y="10" width="45" height="8" rx="4" fill="var(--cl-aqua)" />
      <circle cx="32" cy="-2" r="5" fill="var(--cl-aqua)" />
    </g>
    <path
      d="M233 151l6-7m1 13 9-2m-21-11 1-8"
      fill="none"
      stroke="var(--cl-sun)"
      stroke-width="3.6"
      stroke-linecap="round"
    />
    <g color="var(--cl-night)">
      <use href="#cl-pine" x="346" y="107" width="57" height="152" />
      <use href="#cl-pine" x="304" y="161" width="36" height="97" />
      <path d="M390 221Q232 310 0 227v100h390Z" fill="currentColor" />
    </g>
    <g color="var(--cl-lemon)">
      <use href="#cl-spark" x="87" y="241" width="12" height="12" />
      <use href="#cl-spark" x="280" y="278" width="8" height="8" />
    </g>
  </svg>
  <svg v-else-if="scene === 'moon'" viewBox="0 0 100 100" aria-hidden="true">
    <path d="M67 12A37 37 0 1 0 91 63Q40 69 67 12" fill="var(--cl-lemon)" />
    <use href="#cl-spark" width="15" height="15" x="75" y="25" color="var(--cl-lemon)" />
    <use href="#cl-spark" width="8" height="8" x="5" y="55" color="var(--cl-lemon)" />
  </svg>
  <svg v-else-if="scene === 'dawn'" viewBox="0 0 390 106" aria-hidden="true">
    <path d="m0 68 98-35 122 45 103-68 67 26v70H0Z" fill="var(--cl-iris)" />
    <path d="m0 35 68 16 113-31 100 41 109-22v67H0Z" fill="var(--cl-mauve)" />
    <path d="m0 64 38-17 154 40 120-34 30 5 48-32v80H0Z" fill="var(--cl-salmon)" />
    <path d="M0 84q43-31 81-9 45-6 97 14Q198 76 224 80q64-30 92-13 49-18 74-8v48H0Z" fill="var(--cl-paper)" />
  </svg>
  <svg v-else-if="scene === 'signs'" viewBox="0 0 390 225" aria-hidden="true">
    <circle cx="310" cy="88" r="53" fill="var(--cl-gold)" />
    <path d="m0 119 58-14 75 30 46-35 69 33 76-77 66 65v70H0Z" fill="var(--cl-mauve)" />
    <path d="m285 96 39-40 38 38-29-12-6 8-7-18-16 23 3-12Z" fill="var(--cl-porcelain)" />
    <path d="m0 140 54-18 184 30 100-39 52-4v112H0Z" fill="var(--cl-iris)" />
    <path d="M0 152q173-64 390 25v48H0Z" fill="var(--cl-salmon)" />
    <path d="M0 155Q122 165 207 152t183-15v88H0Z" fill="var(--cl-gold)" />
    <path d="M0 181q145-7 224-11 62-4 166-23v78H0Z" fill="var(--cl-paper)" />
    <path d="M125 205q20-43 122-36t40-12q-39-9 22-13-30 3-3 11t-48 20q-80 2-81 42Z" fill="var(--cl-gold)" />
    <path d="m193 168 4-152" stroke="var(--cl-plum)" stroke-width="12" stroke-linecap="round" />
    <g color="var(--cl-ocean)">
      <use href="#cl-pine" x="10" y="68" width="33" height="88" />
      <use href="#cl-pine" x="40" y="92" width="25" height="61" />
      <use href="#cl-pine" x="354" y="92" width="20" height="51" />
    </g>
    <use href="#cl-face" x="61" y="135" width="53" height="53" color="var(--cl-porcelain)" />
    <path d="M69 150q13-26 34-4l9 6H67Z" fill="var(--cl-rouge)" />
  </svg>
  <svg v-else-if="scene === 'photos'" viewBox="0 0 147 144" aria-hidden="true">
    <g transform="rotate(12 78 61)">
      <rect x="25" y="13" width="106" height="114" rx="5" fill="var(--cl-salmon)" />
      <rect x="31" y="19" width="94" height="84" rx="2" fill="var(--cl-sun)" />
    </g>
    <g transform="rotate(-8 70 74)">
      <rect x="10" y="20" width="109" height="115" rx="4" fill="var(--cl-porcelain)" />
      <path d="M17 27h95v84H17z" fill="var(--cl-gold)" />
      <circle cx="87" cy="51" r="15" fill="var(--cl-sun)" />
      <path d="m17 63 18-10 26 24 14-7 37 21v20H17Z" fill="var(--cl-mauve)" />
      <path d="m17 90 43-36 30 29 22-17v45H17Z" fill="var(--cl-iris)" />
      <path d="m47 65 13-11 16 16-13-5-5 4-2-4Z" fill="var(--cl-paper)" />
      <path d="M17 91q20-13 48 3l47-11v28H17Z" fill="var(--cl-ocean)" />
      <use href="#cl-face" x="30" y="64" width="45" height="45" color="var(--cl-porcelain)" />
      <path d="M37 75q11-16 26-4l9 5H37Z" fill="var(--cl-rouge)" />
      <use href="#cl-face" x="68" y="75" width="33" height="33" color="var(--cl-lemon)" />
    </g>
    <use href="#cl-spark" x="1" y="6" width="17" height="17" color="var(--cl-accent)" />
  </svg>
</template>
