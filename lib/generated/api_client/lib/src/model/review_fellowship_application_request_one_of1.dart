//
// AUTO-GENERATED FILE, DO NOT MODIFY!
//

// ignore_for_file: unused_element
import 'package:built_collection/built_collection.dart';
import 'package:built_value/built_value.dart';
import 'package:built_value/serializer.dart';

part 'review_fellowship_application_request_one_of1.g.dart';

/// ReviewFellowshipApplicationRequestOneOf1
///
/// Properties:
/// * [outcome]
/// * [reason]
/// * [independent]
@BuiltValue()
abstract class ReviewFellowshipApplicationRequestOneOf1 implements Built<ReviewFellowshipApplicationRequestOneOf1, ReviewFellowshipApplicationRequestOneOf1Builder> {
  @BuiltValueField(wireName: r'outcome')
  ReviewFellowshipApplicationRequestOneOf1OutcomeEnum get outcome;
  // enum outcomeEnum {  accept,  decline,  };

  @BuiltValueField(wireName: r'reason')
  String get reason;

  @BuiltValueField(wireName: r'independent')
  bool get independent;

  ReviewFellowshipApplicationRequestOneOf1._();

  factory ReviewFellowshipApplicationRequestOneOf1([void updates(ReviewFellowshipApplicationRequestOneOf1Builder b)]) = _$ReviewFellowshipApplicationRequestOneOf1;

  @BuiltValueHook(initializeBuilder: true)
  static void _defaults(ReviewFellowshipApplicationRequestOneOf1Builder b) => b;

  @BuiltValueSerializer(custom: true)
  static Serializer<ReviewFellowshipApplicationRequestOneOf1> get serializer => _$ReviewFellowshipApplicationRequestOneOf1Serializer();
}

class _$ReviewFellowshipApplicationRequestOneOf1Serializer implements PrimitiveSerializer<ReviewFellowshipApplicationRequestOneOf1> {
  @override
  final Iterable<Type> types = const [ReviewFellowshipApplicationRequestOneOf1, _$ReviewFellowshipApplicationRequestOneOf1];

  @override
  final String wireName = r'ReviewFellowshipApplicationRequestOneOf1';

  Iterable<Object?> _serializeProperties(
    Serializers serializers,
    ReviewFellowshipApplicationRequestOneOf1 object, {
    FullType specifiedType = FullType.unspecified,
  }) sync* {
    yield r'outcome';
    yield serializers.serialize(
      object.outcome,
      specifiedType: const FullType(ReviewFellowshipApplicationRequestOneOf1OutcomeEnum),
    );
    yield r'reason';
    yield serializers.serialize(
      object.reason,
      specifiedType: const FullType(String),
    );
    yield r'independent';
    yield serializers.serialize(
      object.independent,
      specifiedType: const FullType(bool),
    );
  }

  @override
  Object serialize(
    Serializers serializers,
    ReviewFellowshipApplicationRequestOneOf1 object, {
    FullType specifiedType = FullType.unspecified,
  }) {
    return _serializeProperties(serializers, object, specifiedType: specifiedType).toList();
  }

  void _deserializeProperties(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
    required List<Object?> serializedList,
    required ReviewFellowshipApplicationRequestOneOf1Builder result,
    required List<Object?> unhandled,
  }) {
    for (var i = 0; i < serializedList.length; i += 2) {
      final key = serializedList[i] as String;
      final value = serializedList[i + 1];
      switch (key) {
        case r'outcome':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(ReviewFellowshipApplicationRequestOneOf1OutcomeEnum),
          ) as ReviewFellowshipApplicationRequestOneOf1OutcomeEnum;
          result.outcome = valueDes;
          break;
        case r'reason':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(String),
          ) as String;
          result.reason = valueDes;
          break;
        case r'independent':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(bool),
          ) as bool;
          result.independent = valueDes;
          break;
        default:
          unhandled.add(key);
          unhandled.add(value);
          break;
      }
    }
  }

  @override
  ReviewFellowshipApplicationRequestOneOf1 deserialize(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
  }) {
    final result = ReviewFellowshipApplicationRequestOneOf1Builder();
    final serializedList = (serialized as Iterable<Object?>).toList();
    final unhandled = <Object?>[];
    _deserializeProperties(
      serializers,
      serialized,
      specifiedType: specifiedType,
      serializedList: serializedList,
      unhandled: unhandled,
      result: result,
    );
    return result.build();
  }
}

class ReviewFellowshipApplicationRequestOneOf1OutcomeEnum extends EnumClass {

  @BuiltValueEnumConst(wireName: r'accept')
  static const ReviewFellowshipApplicationRequestOneOf1OutcomeEnum accept = _$reviewFellowshipApplicationRequestOneOf1OutcomeEnum_accept;
  @BuiltValueEnumConst(wireName: r'decline')
  static const ReviewFellowshipApplicationRequestOneOf1OutcomeEnum decline = _$reviewFellowshipApplicationRequestOneOf1OutcomeEnum_decline;

  static Serializer<ReviewFellowshipApplicationRequestOneOf1OutcomeEnum> get serializer => _$reviewFellowshipApplicationRequestOneOf1OutcomeEnumSerializer;

  const ReviewFellowshipApplicationRequestOneOf1OutcomeEnum._(String name): super(name);

  static BuiltSet<ReviewFellowshipApplicationRequestOneOf1OutcomeEnum> get values => _$reviewFellowshipApplicationRequestOneOf1OutcomeEnumValues;
  static ReviewFellowshipApplicationRequestOneOf1OutcomeEnum valueOf(String name) => _$reviewFellowshipApplicationRequestOneOf1OutcomeEnumValueOf(name);
}
