function createCounter() {
  let value = 0;
  return function () {
    value += 1;
    return value;
  };
}

const count = createCounter();
console.log(count());
console.log(count());
console.log(count());
