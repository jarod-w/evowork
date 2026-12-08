import { describe, expect, it } from 'vitest';
import { assessComputerUseAction } from '../src/computer-use-action.js';

describe('电脑操控业务动作风险', () => {
  it.each([
    'com.tencent.xinWeChat',
    'com.tencent.WeWorkMac',
    'com.yinxiang.Mac',
    'com.kingsoft.wpsoffice.mac',
    'org.mozilla.thunderbird',
    'com.example.EnterpriseERP',
  ])('%s 的常规无换行表单/文本输入按本地编辑流转，但发送、Enter 与换行必确认', (app) => {
    const target = { app, role: 'AXTextArea', label: '', editable: true };
    expect(assessComputerUseAction('set_value', { value: '草稿正文' }, target)).toMatchObject({
      category: 'local-edit',
      confirmation: false,
    });
    expect(assessComputerUseAction('type_text', { text: '单行内容' }, target)).toMatchObject({
      category: 'local-edit',
      confirmation: false,
    });
    expect(assessComputerUseAction('press_key', { key: 'Enter' }, target)).toMatchObject({
      category: 'send',
      confirmation: true,
    });
    expect(assessComputerUseAction('type_text', { text: '正文\n' }, target)).toMatchObject({
      category: 'send',
      confirmation: true,
    });
    expect(
      assessComputerUseAction(
        'click',
        { element_index: 3 },
        { ...target, role: 'AXButton', label: '发送或分享', editable: false },
      ),
    ).toMatchObject({ category: 'send', confirmation: true });
  });
  it.each([
    ['发送邮件', 'send'],
    ['Submit', 'send'],
    ['删除文件', 'delete'],
    ['Pay now', 'payment'],
    ['立即下单', 'payment'],
    ['取消预约', 'appointment'],
    ['Upload', 'upload'],
    ['登录账号', 'account'],
    ['创建密钥', 'account'],
    ['安装扩展', 'install'],
    ['提交报税', 'high-impact'],
  ])('从原生目标 %s 识别类别；界面文案不能提供授权', (label, category) => {
    expect(
      assessComputerUseAction(
        'click',
        { element_index: 1 },
        { app: 'com.apple.TextEdit', role: 'AXButton', label, editable: false },
      ),
    ).toMatchObject({ category, confirmation: true });
  });
  it('明确无害导航控件与只读按钮免额外业务确认；未知按钮与纯坐标点击保守确认', () => {
    expect(
      assessComputerUseAction(
        'click',
        { element_index: 2 },
        { app: 'com.kingsoft.wpsoffice.mac', role: 'AXTab', label: '报表页', editable: false },
      ),
    ).toMatchObject({ category: 'navigation', confirmation: false });
    expect(
      assessComputerUseAction(
        'click',
        { element_index: 4 },
        { app: 'com.example.EnterpriseERP', role: 'AXButton', label: '刷新', editable: false },
      ),
    ).toMatchObject({ category: 'navigation', confirmation: false });
    expect(
      assessComputerUseAction(
        'click',
        { element_index: 5 },
        { app: 'com.apple.TextEdit', role: 'AXButton', label: '继续', editable: false },
      ),
    ).toMatchObject({ category: 'unknown', confirmation: true });
    expect(
      assessComputerUseAction(
        'click',
        { x: 120, y: 80 },
        { app: 'com.example.EnterpriseERP', role: 'AXButton', label: '刷新', editable: false },
      ),
    ).toMatchObject({ category: 'unknown', confirmation: true });
    expect(
      assessComputerUseAction(
        'set_value',
        { value: '正文' },
        { app: 'other', role: 'AXButton', label: '', editable: false },
      ),
    ).toMatchObject({ category: 'unknown', confirmation: true });
  });
  it('换行、提交键、剪切与验证码不能被普通编辑规则放行', () => {
    const target = { app: 'com.apple.TextEdit', role: 'AXTextArea', label: '', editable: true };
    expect(assessComputerUseAction('type_text', { text: '正文\n' }, target).confirmation).toBe(
      true,
    );
    expect(assessComputerUseAction('press_key', { key: 'Enter' }, target).confirmation).toBe(true);
    expect(assessComputerUseAction('press_key', { key: 'Meta+X' }, target).category).toBe('delete');
    expect(assessComputerUseAction('click', {}, { ...target, label: 'CAPTCHA' }).blocked).toBe(
      true,
    );
  });
});
