function wordError(reference, observed) {
  const words = text => text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  const expected = words(reference), actual = words(observed);
  let previous = Array.from({length: actual.length + 1}, (_, index) => index);
  for (let i = 1; i <= expected.length; i++) {
    const current = [i];
    for (let j = 1; j <= actual.length; j++) {
      current[j] = Math.min(current[j - 1] + 1, previous[j] + 1, previous[j - 1] + Number(expected[i - 1] !== actual[j - 1]));
    }
    previous = current;
  }
  const errors = previous[actual.length];
  return {referenceWords: expected.length, observedWords: actual.length, errors, wordErrorRate: expected.length ? errors / expected.length : Number(errors > 0)};
}
function longestLeftOut(reference, observed) {
  const words = text => text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  const expected = words(reference), actual = words(observed);
  const cost = Array.from({length: expected.length + 1}, (_, i) => Array.from({length: actual.length + 1}, (_, j) => i === 0 ? j : j === 0 ? i : 0));
  for (let i = 1; i <= expected.length; i++) for (let j = 1; j <= actual.length; j++) {
    cost[i][j] = Math.min(cost[i - 1][j] + 1, cost[i][j - 1] + 1, cost[i - 1][j - 1] + Number(expected[i - 1] !== actual[j - 1]));
  }
  let i = expected.length, j = actual.length, run = 0, longest = 0;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && cost[i][j] === cost[i - 1][j - 1] + Number(expected[i - 1] !== actual[j - 1])) { i--; j--; run = 0; }
    else if (i > 0 && cost[i][j] === cost[i - 1][j] + 1) { i--; run++; longest = Math.max(longest, run); }
    else { j--; run = 0; }
  }
  return longest;
}
module.exports = {wordError, longestLeftOut};
