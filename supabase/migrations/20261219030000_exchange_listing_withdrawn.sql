-- 取り下げた出品を含む、成立前の交換を「無効」にする（D-049）。終わり方の理由を足す
alter table app.exchanges drop constraint exchanges_end_reason_check;
alter table app.exchanges add constraint exchanges_end_reason_check
  check (end_reason in ('both_confirmed', 'auto_completed', 'rejected',
                        'declined', 'cancelled_by_requester',
                        'cancelled_by_partner', 'no_show', 'suspended',
                        'prohibited_item', 'called_off_not_as_pictured',
                        'called_off_other', 'expired',
                        'other_exchange_established', 'listing_hidden',
                        'listing_withdrawn'));
