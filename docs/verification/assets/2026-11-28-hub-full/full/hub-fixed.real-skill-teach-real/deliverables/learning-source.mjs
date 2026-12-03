function createCounter(){let value=0;return ()=>++value;}
const a=createCounter(),b=createCounter();console.log(JSON.stringify({a:[a(),a(),a()],b:[b(),b()]}));
