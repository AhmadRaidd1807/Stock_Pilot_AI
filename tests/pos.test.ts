import test from 'node:test';
import assert from 'node:assert/strict';
import {moneyCents,moneyText,cartTotal} from '../src/lib/pos.ts';
test('POS totals use exact cents, including fractional sums',()=>{
 assert.equal(cartTotal([{qty:3,price:'0.10'},{qty:1,price:'0.20'}]),'0.50');
 assert.equal(moneyText(moneyCents('100.00')-moneyCents('12.35')),'87.65');
 assert.equal(cartTotal([{qty:1,price:'999999999999.99'}]),'999999999999.99');
});
test('POS rejects malformed money, invalid quantities and total overflow',()=>{
 for(const amount of ['-1','1.234','NaN','1e2','Infinity','1,000',''])assert.throws(()=>moneyCents(amount));
 for(const qty of [0,-1,1.5,100001])assert.throws(()=>cartTotal([{qty,price:'10'}]));
 assert.throws(()=>cartTotal([{qty:2,price:'999999999999.99'}]));
});
