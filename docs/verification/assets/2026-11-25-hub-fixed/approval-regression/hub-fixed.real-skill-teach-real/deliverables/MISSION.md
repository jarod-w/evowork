# Mission: JavaScript闭包计数器

## Why
用闭包实现一个计数器：每次调用都记得上一次的值，并能解释两个计数器为何互不干扰。

## Success looks like
- 写出 createCounter，让返回的函数持续访问局部变量 value
- 调用同一个计数器三次，依次得到 1、2、3
- 说明两个计数器各自保存独立的 value

## Constraints
- 已有基础（用户自述）：已会函数和变量
- 本轮只交付第一课，不扩展多课；示例必须真实运行核对。

## Out of scope
- 不讲模块、事件监听或其他闭包应用，等待本课反馈后再决定。
