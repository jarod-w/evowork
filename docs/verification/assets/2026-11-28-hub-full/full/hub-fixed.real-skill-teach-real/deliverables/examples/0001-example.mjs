function createCounter() {
  let value = 0;
  return () => ++value;
}

const a = createCounter();
console.log(a());
console.log(a());
console.log(a());
