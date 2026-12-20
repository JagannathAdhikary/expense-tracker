import { describe, it, expect } from 'vitest';
import { evaluate, amountOf, normalize, isExpression, trimTrailing } from '../src/calc.js';

describe('calc.evaluate', () => {
  it('basic arithmetic with precedence', () => {
    expect(evaluate('2+3*4')).toBe(14);
    expect(evaluate('(2+3)*4')).toBe(20);
    expect(evaluate('100/4/5')).toBe(5);
    expect(evaluate('10-3-2')).toBe(5);
  });
  it('accepts typographic operators', () => {
    expect(evaluate('12×3')).toBe(36);
    expect(evaluate('12÷4')).toBe(3);
    expect(evaluate('12−2')).toBe(10);
    expect(evaluate('12x2')).toBe(24);
  });
  it('rounds to paise and avoids float noise', () => {
    expect(evaluate('0.1+0.2')).toBe(0.3);
    expect(evaluate('100/3')).toBe(33.33);
  });
  it('percent is calculator-style', () => {
    expect(evaluate('200+10%')).toBe(220);
    expect(evaluate('200-10%')).toBe(180);
    expect(evaluate('200*10%')).toBe(20);
    expect(evaluate('50/50%')).toBe(100);
    expect(evaluate('500+10%+10%')).toBe(605);
  });
  it('lone percent / bad input is null', () => {
    expect(evaluate('10%')).toBeNull();
    expect(evaluate('')).toBeNull();
    expect(evaluate('12+')).toBeNull();
    expect(evaluate('*5')).toBeNull();
    expect(evaluate('1..2+1')).toBeNull();
    expect(evaluate('(1+2')).toBeNull();
    expect(evaluate('1+2)')).toBeNull();
  });
  it('division by zero is null', () => {
    expect(evaluate('5/0')).toBeNull();
    expect(evaluate('5/(2-2)')).toBeNull();
  });
  it('unary minus', () => {
    expect(evaluate('-5+10')).toBe(5);
    expect(evaluate('5*-2')).toBe(-10);
  });
  it('never executes code', () => {
    expect(evaluate('alert(1)')).toBeNull();
    expect(amountOf('12abc')).toBeNaN();
    expect(evaluate('1;2')).toBe(null);
  });
});

describe('calc helpers', () => {
  it('normalize strips junk and maps operators', () => {
    expect(normalize('₹1,200 × 2')).toBe('1200*2');
  });
  it('isExpression', () => {
    expect(isExpression('120')).toBe(false);
    expect(isExpression('120.5')).toBe(false);
    expect(isExpression('-5')).toBe(false);
    expect(isExpression('12+3')).toBe(true);
    expect(isExpression('(5)')).toBe(true);
  });
  it('trimTrailing', () => {
    expect(trimTrailing('12+3×')).toBe('12+3');
    expect(trimTrailing('12+')).toBe('12');
  });
  it('amountOf keeps plain numbers untouched', () => {
    expect(amountOf('120.555')).toBe(120.555);
    expect(amountOf('')).toBeNaN();
    expect(amountOf('.')).toBeNaN();
    expect(amountOf('100+50')).toBe(150);
    expect(amountOf('1+')).toBeNaN();
  });
});
