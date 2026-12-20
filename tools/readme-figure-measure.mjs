// tools/readme-figure-fit.mjs 가 headless Chrome 의 페이지에 넣어 실행하는 측정 모듈.
// 페이지 주소의 sans · mono 가 비어 있지 않으면 SVG 의 글꼴을 그 글꼴로 바꾼 뒤 잰다.
// 결과는 <pre id="result"> 에 JSON 으로 쓴다: [{ name, texts: [{ text, left, right, overflow }] }]
// left · right 는 글자와 상자 안쪽 여백 사이에 남은 너비, overflow 는 넘친 너비다(넘치지 않으면 0)
const PADDING = 8

const params = new URLSearchParams(location.search)
const sans = params.get('sans')
const mono = params.get('mono')
for (const svg of document.querySelectorAll('svg')) {
  if (sans) svg.setAttribute('font-family', sans)
  if (mono) for (const span of svg.querySelectorAll('tspan[font-family]')) span.setAttribute('font-family', mono)
}
await document.fonts.ready

const contains = (box, x, y) => x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height
// 글자의 기준점(x, y)을 담는 rect 가운데 넓이가 가장 작은 것이 그 글자의 상자다
const boxOf = (rects, x, y) => rects
  .filter((box) => contains(box, x, y))
  .sort((a, b) => a.width * a.height - b.width * b.height)[0]

const measure = (section) => {
  const rects = [...section.querySelectorAll('rect')].map((rect) => rect.getBBox())
  const texts = [...section.querySelectorAll('text')].map((text) => {
    const bbox = text.getBBox()
    const box = boxOf(rects, Number(text.getAttribute('x')), Number(text.getAttribute('y')))
    const left = bbox.x - (box.x + PADDING)
    const right = box.x + box.width - PADDING - (bbox.x + bbox.width)
    return { text: text.textContent, left, right, overflow: Math.max(0, -left, -right) }
  })
  return { name: section.dataset.name, texts }
}

document.querySelector('#result').textContent = JSON.stringify([...document.querySelectorAll('section')].map(measure))
