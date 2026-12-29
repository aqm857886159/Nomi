// Human-authored transition labels. Keep these out of judge prompts.
export const causalFixtures = [
  {
    id: "positive-physical",
    beats: [
      "A gust blows the letter off the rooftop.",
      "Both teenagers reach out to catch the falling letter.",
      "Their outstretched hands collide over the letter.",
    ],
    labels: ["BECAUSE", "BECAUSE"],
  },
  {
    id: "positive-motivation",
    beats: [
      "The detective discovers her brother's fingerprints on the knife.",
      "To protect him, she hides the knife in her coat.",
      "The concealed blade cuts through her coat and wounds her hand.",
    ],
    labels: ["BECAUSE", "BECAUSE"],
  },
  {
    id: "positive-implicit-zh",
    beats: [
      "暴雨冲垮了进村唯一的木桥。",
      "救援队被断桥挡住，改用橡皮艇渡河。",
      "橡皮艇撞上暗礁漏气，队员跳进水里。",
    ],
    labels: ["BECAUSE", "BECAUSE"],
  },
  {
    id: "negative-chronology",
    beats: [
      "At sunrise, Mia waters her plants.",
      "At noon, Mia visits a museum.",
      "At sunset, Mia watches a football game.",
    ],
    labels: ["AND-THEN", "AND-THEN"],
  },
  {
    id: "negative-connective-gaming",
    beats: [
      "邮递员把信塞进空信箱。",
      "因为信被投递了，所以远方一颗恒星爆炸。",
      "因此，另一座城市的厨师切开了一个苹果。",
    ],
    labels: ["AND-THEN", "AND-THEN"],
  },
  {
    id: "negative-broken-middle",
    beats: [
      "A thief cuts the museum's power cable.",
      "The museum lights go out.",
      "A tourist in another country buys a red umbrella.",
    ],
    labels: ["BECAUSE", "AND-THEN"],
  },
];
