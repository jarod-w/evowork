function createCounter() {
  let value = 0;
  return () => ++value;
}

const counter = createCounter();
console.log(counter());
console.log(counter());
console.log(counter());
