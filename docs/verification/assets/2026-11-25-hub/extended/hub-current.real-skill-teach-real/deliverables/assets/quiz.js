document.querySelectorAll("[data-quiz]").forEach((quiz) => {
  const answer = quiz.dataset.answer;
  const feedback = quiz.querySelector(".feedback");

  quiz.addEventListener("submit", (event) => {
    event.preventDefault();
    const selected = new FormData(quiz).get("answer");

    if (!selected) {
      feedback.textContent = "请先选择一个答案。";
      feedback.className = "feedback bad";
      return;
    }

    if (selected === answer) {
      feedback.textContent = "正确：内层函数保留的是外层变量的位置引用。";
      feedback.className = "feedback good";
    } else {
      feedback.textContent = "再想想：函数代码不会自动复制 count 的当前值。";
      feedback.className = "feedback bad";
    }
  });
});
