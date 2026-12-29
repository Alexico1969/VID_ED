/** When things happen in each intro clip (seconds); shared by the picture and the sound. */
export const TIMES = {
  intro: {
    dur: 9,
    cut0: 0.35, // the torch starts cutting the door…
    cut1: 1.75, // …and is through
    burst: 2.0, // the doors blow open
    clash: 3.0, // the swords meet
    fire0: 3.1, // the flame catches
    fire1: 4.1,
    text0: 4.7, // the name types on
    text1: 5.7,
    title: 'F0RCED ENTRY',
    sub: 'PRESENTS',
    sub0: 6.2,
    fade: 0,
  },
  mini: {
    dur: 6.1,
    cut0: 0.1,
    cut1: 0.85,
    burst: 1.0,
    clash: 1.8,
    fire0: 1.88,
    fire1: 2.6,
    text0: 2.9,
    text1: 3.6,
    title: 'F0RCED ENTRY',
    sub: '',
    sub0: 0,
    fade: 0.7, // to black at the end
  },
};
