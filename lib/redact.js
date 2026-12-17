// Customers sometimes type their card number into a chat box or a notes field.
// Veloceia never needs a card number, so anything that looks like one (13-19
// digits that pass the Luhn check) is replaced before it is saved or sent to the AI.

function passesLuhn(digits) {
  let sum = 0
  let double = false
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = digits.charCodeAt(i) - 48
    if (double) { n *= 2; if (n > 9) n -= 9 }
    sum += n
    double = !double
  }
  return sum % 10 === 0
}

export function redactCardNumbers(text) {
  if (!text) return text
  return String(text).replace(/(?<![\d])(?:\d[ -]?){12,18}\d(?![\d])/g, (match) => {
    const digits = match.replace(/[ -]/g, '')
    if (digits.length < 13 || digits.length > 19) return match
    return passesLuhn(digits) ? '[card number removed]' : match
  })
}
